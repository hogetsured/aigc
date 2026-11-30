import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { parseAuditLog } from '../server/audit.ts'
import { PRESETS, buildPresetScene } from '../src/data/presets.ts'
import { validateDirective } from '../src/engine/validateDirective.ts'
import { buildFallbackReply, createSceneFacts, hasStageAction, normalizeGuideRequest, targetLevel, toDirectorDirective, validatePedagogyJson } from '../shared/socratic.ts'
import { GuideService, parseModelJson } from '../server/service.ts'
import { createApp } from '../server/app.ts'
import { compileLocalProblem, RECONSTRUCTION_EXAMPLES } from '../shared/problemCompiler.ts'
import { compileLocalSurfaceProblem } from '../shared/surfaceCompiler.ts'
import { TRAPEZOID_EXAMPLE } from '../shared/customProblem.ts'
import { buildSceneDSL } from '../src/engine/sceneDsl.ts'
import { describeEngineStatus } from '../shared/engineStatus.ts'
import { MAX_PROBLEM_IMAGE_BYTES } from '../shared/problemExtraction.ts'
import { surfaceUnsupportedImageMessage, surfaceVisionPrompt, unsupportedImageMessage, visionPrompt } from '../server/visionPrompt.ts'
import { requestProblem } from '../src/services/guideApi.ts'

function request(id = 'cube-mnp', value = .25, intent = 'question', step = 1) {
  return { question: '请依据此刻的截面引导我，先不直接解答。', history: [], intent, sceneState: createSceneFacts(buildPresetScene(id, value), false, step) }
}
function pedagogy(req) {
  const { pedagogyReply, scaffoldLevel, nextSuggestedStep, actionLabel, directives } = buildFallbackReply(req)
  return { pedagogyReply, scaffoldLevel, nextSuggestedStep, actionLabel, directives }
}
const envelope = (content) => ({ choices: [{ message: { content } }] })
function json(res, status, body) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
async function serve(t, handler) {
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }))
  return `http://127.0.0.1:${server.address().port}`
}
async function fixture(t, handler = (_req, res) => json(res, 503, {}), overrides = {}, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'liji-api-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const base = await serve(t, async (req, res) => {
    let text = ''; for await (const chunk of req) text += chunk
    await handler(req, res, text ? JSON.parse(text) : undefined)
  })
  const config = { port: 3001, apiKey: 'test-only-credential', baseUrl: `${base}/v1`, model: 'test-model', production: false, distDir: join(dir, 'dist'), auditFile: join(dir, 'audit.json'), ...overrides }
  return { dir, config, service: new GuideService(config, options) }
}

const pngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQksAAAAASUVORK5CYII='
const postJson = (base, path, value) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })
const readAudit = async file => parseAuditLog(await readFile(file, 'utf8'))
const execFileAsync = promisify(execFile)

const coneStatement = '已知圆锥的底面半径为 3，高为 4，求圆锥的侧面积和体积。'
const curvedStatement = '求双抛物面 z=x^2+y^2 与 z=2-x^2-y^2 所围区域的体积。'
const profileStatement = '将曲线 y=√x 与 x 轴之间的区域（0≤x≤4）绕 x 轴旋转，求体积和侧面积。'
const yTypeStatement = '求 0≤y≤1、y²≤x≤y、0≤z≤1+y 内的体积。'

function surfaceProfile() {
  return {
    version: 1, kind: 'general_revolution', axis: 'x', uMin: 0, uMax: 4,
    outerRadiusExpr: 'sqrt(x)', profileLabel: 'y=√x', defaultSectionMode: 'disk',
    title: '抛物线旋转体', statement: profileStatement, formula: 'V=8π', guidance: '沿轴观察截面。',
    parameter: { min: 0, max: 1, initial: .5 },
  }
}

function surfaceGuideRequest(statement = curvedStatement) {
  const { surfaceDsl } = compileLocalSurfaceProblem(statement)
  return {
    question: '这条射线的两个端点分别在哪个曲面上？', history: [], surfaceDsl, param: .5,
    demoMode: 'ray', sectionMode: 'horizontal', showProjection: false, showSpheres: false, axes: false, mode: 'student',
  }
}

test('surface guide sends a compact deterministic snapshot, repairs JSON and audits only metadata', async t => {
  const request = surfaceGuideRequest()
  request.history = Array.from({ length: 13 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: '私密历史消息 ' + i }))
  const switched = { ...request, question: '如何读出当前水平截面的面积？', demoMode: 'slice' }
  const calls = []
  const f = await fixture(t, undefined, { compileModel: 'surface-compiler' }, {
    fetch: async (_url, { body }) => {
      calls.push(JSON.parse(body))
      if (calls.length === 1) return Response.json(envelope('{"pedagogyReply":"先固定投影点。","directives":{}}'))
      const { snapshot } = JSON.parse(calls.at(-1).messages[1].content)
      return Response.json(envelope(JSON.stringify({
        pedagogyReply: snapshot.mode === 'ray' ? '下端在下曲面，当前下界为 ' + snapshot.liveRay.zLow + '。' : '先固定截面高度，再检查投影范围。',
        actionLabel: ' 观察当前区域 ',
        followUpPrompts: ['  **怎样确定下界？** ', '[怎样设置投影？](https://example.com)', 8, '这是一条超过十八个字符的追问提示用来校验长度限制', '多余的问题'],
        directives: { setParamValue: 99, demoMode: 'slice', sectionMode: 'invalid', toggleAxes: true, toggleProjection: 'true', toggleSpheres: null, cameraPreset: 'reset', extra: true },
      })))
    },
  })
  const base = await serve(t, createApp(f.config, f.service))
  const response = await postJson(base, '/api/surface-guide', { ...request, question: ' ' + request.question + ' ', param: -5 })
  assert.equal(response.status, 200)
  const reply = await response.json()
  assert.equal(reply.mode, 'live')
  assert.equal(reply.model, f.config.model)
  assert.equal(reply.auditRecorded, true)
  assert.equal(reply.pedagogyReply, '下端在下曲面，当前下界为 0.25。')
  assert.equal(reply.actionLabel, '观察当前区域')
  assert.deepEqual(reply.followUpPrompts.slice(0, 2), ['怎样确定下界？', '怎样设置投影？'])
  assert.equal(reply.followUpPrompts.length, 3)
  assert.equal(reply.followUpPrompts[2].length, 18)
  assert.deepEqual(reply.directives, { setParamValue: 1, demoMode: 'slice', toggleAxes: true, toggleSpheres: null, cameraPreset: 'reset' })
  const [initial, repaired] = calls
  assert.equal(calls.length, 2)
  assert.equal(initial.model, f.config.model)
  assert.equal(initial.response_format.type, 'json_object')
  assert.match(initial.messages[0].content, /苏格拉底式/)
  assert.match(JSON.parse(repaired.messages.at(-1).content).instruction, /曲面快照/)
  const { snapshot, ...context } = JSON.parse(initial.messages[1].content)
  assert.deepEqual(context, { question: request.question, history: request.history.slice(-12), mode: 'student', axes: false, showProjection: false, showSpheres: false })
  assert.equal(snapshot.kind, 'integral_region')
  assert.equal(snapshot.mode, 'ray')
  assert.equal(snapshot.param, 0)
  assert.equal(snapshot.liveRay.zHigh, 1.75)
  assert.ok(Math.abs(snapshot.volume - Math.PI) < 1e-10)
  assert.equal((await (await postJson(base, '/api/surface-guide', switched)).json()).mode, 'live')
  const { snapshot: slice } = JSON.parse(calls.at(-1).messages[1].content)
  assert.equal(slice.mode, 'slice')
  assert.deepEqual(Object.keys(slice.liveSliceSummary), ['z0', 'area'])
  assert.equal(slice.liveSliceSummary.z0, 1)
  for (const model of [snapshot, slice]) assert.doesNotMatch(JSON.stringify(model), /"mesh"|"contours?"/)

  const serialized = await readFile(f.config.auditFile, 'utf8')
  const audit = parseAuditLog(serialized)
  assert.deepEqual(audit.map(entry => entry.outcome), ['retry-validation-repair', 'success', 'success'])
  for (const entry of audit.slice(0, 2)) {
    assert.equal(entry.toolName, 'surface-guide.chat.completions')
    assert.equal(entry.model, reply.model)
    assert.equal(entry.requestId, reply.requestId)
    assert.ok(Number.isFinite(Date.parse(entry.timestamp)))
    assert.equal(entry.promptSummary.questionCharacters, request.question.length)
    assert.equal(entry.promptSummary.historyMessages, 12)
  }
  for (const raw of [request.question, switched.question, curvedStatement, '私密历史消息', reply.pedagogyReply, f.config.apiKey]) assert.ok(!serialized.includes(raw))
})

test('surface guide rejects invalid payloads with a Chinese diagnostic before calling the model', async t => {
  const f = await fixture(t)
  const base = await serve(t, createApp(f.config, f.service))
  const request = surfaceGuideRequest(coneStatement)
  for (const [changes, diagnostic] of [
    [{ question: ' ' }, /提问/], [{ question: '问'.repeat(1201) }, /提问/], [{ history: {} }, /对话历史/],
    [{ history: [{ role: 'system', content: 'text' }] }, /对话角色/], [{ history: [{ role: 'user', content: '问'.repeat(4001) }] }, /对话内容/],
    [{ param: '0.5' }, /当前参数/], [{ demoMode: 'axial' }, /演示模式/], [{ sectionMode: 'ray' }, /截面模式/],
    [{ mode: 'stage' }, /辅导模式/], [{ axes: 'true' }, /显示状态/], [{ surfaceDsl: {} }, /曲面模型/],
    [{ intent: 1 }, /辅导意图/], [{ tiltDeg: '45' }, /倾角/], [{ rayPoint: [1] }, /投影点/],
    [{ sliceZ: '1' }, /切片高度/], [{ highlightPart: 'random' }, /高亮部位/],
  ]) {
    const response = await postJson(base, '/api/surface-guide', { ...request, ...changes })
    assert.equal(response.status, 400)
    const reply = await response.json()
    assert.equal(reply.error, 'invalid-request')
    assert.match(reply.message, diagnostic)
  }
  await assert.rejects(readFile(f.config.auditFile, 'utf8'), { code: 'ENOENT' })
})

test('live surface stage guide uses deterministic snapshots and validates spatial directives', async t => {
  const calls = []
  const responses = [
    { demoMode: 'slice', rayPoint: [3, 0], sliceZ: 20, highlightPart: 'intersection', toggleProjection: true, cameraPreset: 'top' },
    { sectionMode: 'tilted', tiltDeg: 97, highlightPart: 'not-a-part', rayPoint: ['invalid', 0], toggleAxes: false },
    { sectionMode: 'disk', highlightPart: 'profile', cameraPreset: 'side', rayPoint: null, sliceZ: null },
  ]
  const f = await fixture(t, (_req, res, body) => {
    const fields = responses[calls.length]
    calls.push(body.messages)
    json(res, 200, envelope(JSON.stringify({ pedagogyReply: '已调整场景。', actionLabel: '调整场景', directives: fields })))
  })
  const base = await serve(t, createApp(f.config, f.service))
  const integral = surfaceGuideRequest()
  const cases = [
    { ...integral, intent: 'stage', history: [{ role: 'user', content: '私密历史' }], mode: 'teacher',
      question: '俯视并高亮交线', rayPoint: [.4, 0], highlightPart: 'upper' },
    { ...surfaceGuideRequest(coneStatement), intent: 'stage', question: '斜截倾角调大', sectionMode: 'tilted', tiltDeg: 40 },
    { ...integral, intent: 'stage', question: '显示母线与圆盘', sectionMode: 'disk',
      surfaceDsl: { ...surfaceProfile(), symbolicAssumptions: [{ symbol: 'R', value: 2 }], teachingSteps: ['找轴', '截面', '积分'] } },
  ]
  const replies = []
  for (const req of cases) {
    const response = await postJson(base, '/api/surface-guide', req)
    assert.equal(response.status, 200)
    replies.push(await response.json())
  }
  assert.ok(replies.every(reply => reply.mode === 'live' && reply.auditRecorded))
  const [ray, tilt, profile] = replies.map(reply => reply.directives)
  assert.deepEqual(ray, { ...responses[0], rayPoint: [.999999, 0], sliceZ: 2 })
  assert.deepEqual(tilt, { sectionMode: 'tilted', tiltDeg: 85, toggleAxes: false })
  assert.deepEqual(profile, responses[2])
  const [rayContext, tiltContext, profileContext] = calls.map(messages => JSON.parse(messages[1].content))
  assert.equal(rayContext.intent, 'stage')
  assert.deepEqual(rayContext.history, [])
  assert.match(calls[0][0].content, /教师控图.*1 至 2 句/)
  assert.match(calls[0][0].content, /禁止一切 Markdown/)
  assert.deepEqual(rayContext.snapshot.rayPoint, [.4, 0])
  assert.equal(rayContext.snapshot.highlightPart, 'upper')
  assert.ok(Math.abs(rayContext.snapshot.liveRay.zLow - .16) < 1e-12)
  assert.equal(tiltContext.snapshot.tiltDeg, 40)
  assert.equal(tiltContext.snapshot.sectionSummary.tiltDeg, 40)
  assert.equal(tiltContext.snapshot.sectionSummary.shape, '椭圆')
  assert.equal(profileContext.snapshot.kind, 'general_revolution')
  assert.deepEqual(profileContext.snapshot.symbolicAssumptions, [{ symbol: 'R', value: 2 }])
  assert.equal(profileContext.snapshot.sectionSummary.mode, 'disk')
  assert.ok(Math.abs(profileContext.snapshot.volume - 8 * Math.PI) < 1e-12)
  assert.doesNotMatch(JSON.stringify(profileContext.snapshot), /"mesh"|"axialPolygon"/)
})

test('offline surface stage commands change the view and use the current model to clamp values', async t => {
  const f = await fixture(t, undefined, { apiKey: '' })
  const base = await serve(t, createApp(f.config, f.service))
  const integral = surfaceGuideRequest()
  const cone = surfaceGuideRequest(coneStatement)
  const profile = { ...integral, surfaceDsl: surfaceProfile(), sectionMode: 'disk' }
  for (const [req, question, expected] of [
    [integral, '俯视，高亮交线，关闭坐标轴', { cameraPreset: 'top', highlightPart: 'intersection', toggleProjection: true, toggleAxes: false }],
    [integral, '切片到 z=50', { demoMode: 'slice', sliceZ: 2 }],
    [integral, '在 (0.5, 0) 穿线', { demoMode: 'ray', rayPoint: [.5, 0] }],
    [cone, '显示内切球', { sectionMode: 'axial', highlightPart: 'inscribed_sphere', toggleSpheres: true }],
    [cone, '倾角 100 度', { sectionMode: 'tilted', tiltDeg: 85 }],
    [profile, '切换轴截面并高亮母线', { sectionMode: 'axial', highlightPart: 'profile' }],
  ]) {
    const response = await postJson(base, '/api/surface-guide', { ...req, intent: 'stage', question })
    assert.equal(response.status, 200)
    const reply = await response.json()
    assert.equal(reply.mode, 'fallback')
    assert.equal(reply.reason, 'missing-key')
    assert.deepEqual(reply.directives, expected)
    assert.match(reply.pedagogyReply, /^已.+。$/)
  }
  const response = await postJson(base, '/api/surface-guide', { ...profile, mode: 'teacher' })
  const reply = await response.json()
  assert.match(reply.pedagogyReply, /外半径.*内半径.*体积约为 25\.1327/)
})

test('surface guide returns safe grounded replies when offline or after an upstream retry', async t => {
  const offline = await fixture(t, undefined, { apiKey: '' })
  const offlineBase = await serve(t, createApp(offline.config, offline.service))
  const offlineResponse = await postJson(offlineBase, '/api/surface-guide', surfaceGuideRequest())
  assert.equal(offlineResponse.status, 200)
  const hint = await offlineResponse.json()
  assert.equal(hint.mode, 'fallback')
  assert.equal(hint.reason, 'missing-key')
  assert.match(hint.pedagogyReply, /投影.*下边界.*上边界/)
  assert.doesNotMatch(hint.pedagogyReply, /3\.14159/)
  assert.deepEqual(hint.directives, { toggleAxes: true, toggleProjection: true })
  await assert.rejects(readFile(offline.config.auditFile, 'utf8'), { code: 'ENOENT' })

  const calls = []
  const upstream = await fixture(t, undefined, {}, {
    fetch: async (_url, { body }) => {
      calls.push(JSON.parse(body))
      return Response.json({ error: 'unavailable' }, { status: 503 })
    },
  })
  const base = await serve(t, createApp(upstream.config, upstream.service))
  const request = { ...surfaceGuideRequest(coneStatement), question: '怎样用轴截面理解圆锥？', mode: 'teacher', sectionMode: 'axial' }
  const response = await postJson(base, '/api/surface-guide', request)
  assert.equal(response.status, 200)
  const reply = await response.json()
  assert.equal(reply.mode, 'fallback')
  assert.equal(reply.reason, 'upstream-error')
  assert.equal(reply.model, upstream.config.model)
  assert.equal(reply.auditRecorded, true)
  assert.match(reply.pedagogyReply, /等腰三角形.*体积约为 37\.6991/)
  assert.deepEqual(reply.directives, { toggleAxes: true, sectionMode: 'axial' })
  assert.equal(calls.length, 2)
  assert.match(calls[0].messages[0].content, /分步推导/)
  const { snapshot } = JSON.parse(calls[0].messages[1].content)
  assert.equal(snapshot.kind, 'revolution_solid')
  assert.equal(snapshot.slantHeight, 5)
  assert.deepEqual(snapshot.sectionSummary, { mode: 'axial', z0: 2, tiltDeg: 90, shape: '等腰三角形', radius: null, area: 12 })
  assert.doesNotMatch(JSON.stringify(snapshot), /"mesh"|"contours?"/)
  const audit = await readAudit(upstream.config.auditFile)
  assert.deepEqual(audit.map(entry => [entry.requestId, entry.outcome]), [
    [reply.requestId, 'retry-transient-upstream'], [reply.requestId, 'upstream-error'],
  ])
})

test('surface guide aborts the upstream request when the client disconnects', { timeout: 4000 }, async t => {
  const started = Promise.withResolvers(), aborted = Promise.withResolvers()
  const f = await fixture(t, undefined, {}, {
    fetch: async (_url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => {
        aborted.resolve()
        reject(signal.reason)
      }, { once: true })
      started.resolve()
    }),
  })
  const finished = Promise.withResolvers()
  const guideSurface = f.service.guideSurface.bind(f.service)
  t.mock.method(f.service, 'guideSurface', async (...args) => {
    try { return await guideSurface(...args) }
    finally { finished.resolve() }
  })
  const base = await serve(t, createApp(f.config, f.service))
  const controller = new AbortController()
  const response = fetch(base + '/api/surface-guide', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(surfaceGuideRequest()), signal: controller.signal,
  })
  await started.promise
  controller.abort()
  await assert.rejects(response, { name: 'AbortError' })
  await aborted.promise
  await finished.promise
  const [entry] = await readAudit(f.config.auditFile)
  assert.equal(entry.outcome, 'timeout-or-aborted')
})

test('surface route compiles a live model and audits only attempt metadata', async t => {
  const notes = '截面图中标出了高和半径'
  const surfaceDsl = { ...compileLocalSurfaceProblem(coneStatement).surfaceDsl, statement: '见输入题干' }
  const f = await fixture(t, (_req, res, body) => {
    assert.equal(body.model, 'surface-compiler')
    assert.equal(body.max_tokens, 24576)
    assert.equal(body.reasoning_effort, 'high')
    assert.equal(body.response_format.type, 'json_object')
    assert.match(body.messages[0].content, /integral_region/)
    assert.deepEqual(JSON.parse(body.messages[1].content), { statement: coneStatement, diagramNotes: notes })
    json(res, 200, envelope(JSON.stringify({ supported: true, surfaceDsl })))
  }, { compileModel: 'surface-compiler', compileThinking: 'disabled', compileReasoningEffort: 'high' })
  const base = await serve(t, createApp(f.config, f.service))
  assert.equal((await postJson(base, '/api/parse-surface', { statement: '', diagramNotes: notes })).status, 400)
  assert.equal((await postJson(base, '/api/parse-surface', { statement: coneStatement, diagramNotes: 17 })).status, 400)
  const reply = await (await postJson(base, '/api/parse-surface', { statement: `**${coneStatement}**`, diagramNotes: ` ${notes} ` })).json()
  assert.equal(reply.ok, true)
  assert.equal(reply.mode, 'live')
  assert.equal(reply.surfaceDsl.statement, coneStatement)
  assert.equal(reply.surfaceDsl.shape, 'cone')
  assert.equal(reply.auditRecorded, true)
  const serialized = await readFile(f.config.auditFile, 'utf8')
  const [entry] = parseAuditLog(serialized)
  assert.equal(entry.toolName, 'parse-surface.chat.completions')
  assert.equal(entry.requestId, reply.requestId)
  assert.equal(entry.promptSummary.questionCharacters, coneStatement.length)
  for (const raw of [notes, coneStatement, f.config.apiKey]) assert.ok(!serialized.includes(raw))
})

test('surface compiler route accepts general profiles and Y-type Cartesian regions with redacted audits', async t => {
  const region = { ...compileLocalSurfaceProblem(curvedStatement).surfaceDsl, statement: yTypeStatement,
    domain: { coord: 'cartesian_y', yMin: 0, yMax: 1, xMinExpr: 'y^2', xMaxExpr: 'y' },
    axis: 'z', zLowExpr: '0', zHighExpr: '1+y', formula: 'V=\\iint_D(1+y)\\,dA',
    domainLabel: 'y^2≤x≤y', zBoundsLabel: '0≤z≤1+y' }
  const models = [surfaceProfile(), region]
  let call = 0
  const f = await fixture(t, (_req, res, body) => {
    const model = models[call++]
    const prompt = body.messages[0].content
    for (const token of ['general_revolution', 'cartesian_y', 'symbolicAssumptions', 'min(...)', 'max(...)']) assert.ok(prompt.includes(token))
    assert.equal(JSON.parse(body.messages[1].content).statement, model.statement)
    json(res, 200, envelope(JSON.stringify({ supported: true, surfaceDsl: model })))
  })
  const base = await serve(t, createApp(f.config, f.service))
  const replies = []
  for (const model of models) {
    const response = await postJson(base, '/api/parse-surface', { statement: model.statement })
    assert.equal(response.status, 200)
    const reply = await response.json()
    replies.push(reply)
    assert.equal(reply.mode, 'live')
    assert.equal(reply.auditRecorded, true)
    assert.deepEqual(reply.surfaceDsl, model)
  }
  const audit = await readFile(f.config.auditFile, 'utf8')
  assert.deepEqual(parseAuditLog(audit).map(({ toolName, outcome, requestId }) => ({ toolName, outcome, requestId })),
    replies.map(({ requestId }) => ({ toolName: 'parse-surface.chat.completions', outcome: 'success', requestId })))
  for (const raw of [profileStatement, yTypeStatement, f.config.apiKey, 'sqrt(x)']) assert.ok(!audit.includes(raw))
})

test('surface route repairs an inverted model with a surface-specific diagnostic', async t => {
  const surfaceDsl = compileLocalSurfaceProblem(curvedStatement).surfaceDsl
  const incorrect = { ...surfaceDsl, zHighExpr: '-1' }
  let attempts = 0
  const f = await fixture(t, (_req, res, body) => {
    attempts++
    if (attempts === 1) json(res, 200, envelope(JSON.stringify({ supported: true, surfaceDsl: incorrect, scratchpad: 'private scratchpad' })))
    else {
      const repair = JSON.parse(body.messages.at(-1).content)
      assert.match(repair.validationError, /z 上下界颠倒/)
      assert.match(repair.instruction, /SurfaceDSL/)
      assert.deepEqual(JSON.parse(body.messages.at(-2).content), { supported: true, surfaceDsl: incorrect })
      json(res, 200, envelope(JSON.stringify(surfaceDsl)))
    }
  })
  const base = await serve(t, createApp(f.config, f.service))
  const reply = await (await postJson(base, '/api/parse-surface', { statement: curvedStatement })).json()
  assert.equal(reply.mode, 'live')
  assert.deepEqual(reply.surfaceDsl, surfaceDsl)
  assert.equal(attempts, 2)
  const audit = await readAudit(f.config.auditFile)
  assert.deepEqual(audit.map(entry => entry.outcome), ['retry-validation-repair', 'success'])
})

test('surface route escalates to a different compiler with a fresh prompt and shared audit ID', async t => {
  const surfaceDsl = compileLocalSurfaceProblem(curvedStatement).surfaceDsl
  const calls = []
  const f = await fixture(t, (_req, res, body) => {
    calls.push(body)
    const candidate = body.model === 'fallback-surface' ? surfaceDsl : { ...surfaceDsl, zLowExpr: 'window' }
    json(res, 200, envelope(JSON.stringify({ supported: true, surfaceDsl: candidate })))
  }, { compileModel: 'primary-surface', compileFallbackModel: 'fallback-surface' })
  const base = await serve(t, createApp(f.config, f.service))
  const reply = await (await postJson(base, '/api/parse-surface', { statement: curvedStatement })).json()
  assert.equal(reply.mode, 'live')
  assert.equal(reply.model, 'fallback-surface')
  assert.equal(reply.auditRecorded, true)
  assert.deepEqual(calls.map(body => body.model), ['primary-surface', 'primary-surface', 'fallback-surface'])
  assert.equal(calls[1].messages.length, 4)
  assert.deepEqual(calls[2].messages, calls[0].messages)
  const audit = await readAudit(f.config.auditFile)
  assert.deepEqual(audit.map(entry => [entry.attempt, entry.requestId, entry.outcome]), [
    [1, reply.requestId, 'retry-validation-repair'], [2, reply.requestId, 'invalid-model-response'], [1, reply.requestId, 'success'],
  ])
  const health = await (await fetch(`${base}/api/health`)).json()
  assert.deepEqual(Object.keys(health).sort(), ['mode', 'status'])
  assert.equal(health.mode, 'live')
  assert.equal((await f.service.health()).model, 'fallback-surface')
})

test('surface route streams heartbeat whitespace before returning valid JSON', async t => {
  const f = await fixture(t, undefined, { apiKey: '' })
  const pending = Promise.withResolvers()
  t.mock.method(f.service, 'parseSurface', () => pending.promise)
  const base = await serve(t, createApp(f.config, f.service, { heartbeatMs: 15 }))
  const response = await fetch(`${base}/api/parse-surface`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ statement: coneStatement }), signal: AbortSignal.timeout(4000),
  })
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
  const jsonResponse = response.clone()
  const reader = response.body.getReader()
  for (let i = 0; i < 2; i++) {
    const chunk = await reader.read()
    assert.equal(chunk.done, false)
    assert.ok(chunk.value.every(byte => byte === 0x20))
  }
  reader.releaseLock()
  const reply = { ...compileLocalSurfaceProblem(coneStatement), mode: 'fallback' }
  pending.resolve(reply)
  const [body] = await Promise.all([jsonResponse.json(), response.body.cancel()])
  assert.deepEqual(body, reply)
})

test('surface route aborts generation on disconnect and skips escalation', async t => {
  const started = Promise.withResolvers(), stopped = Promise.withResolvers()
  const calls = []
  const f = await fixture(t, undefined, { compileModel: 'primary-surface', compileFallbackModel: 'fallback-surface' }, {
    fetch: async (_url, { body, signal }) => {
      calls.push(JSON.parse(body).model)
      started.resolve()
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    },
  })
  const parseSurface = f.service.parseSurface.bind(f.service)
  t.mock.method(f.service, 'parseSurface', async (...args) => {
    try { return await parseSurface(...args) }
    finally { stopped.resolve(args[1].aborted) }
  })
  const base = await serve(t, createApp(f.config, f.service))
  const controller = new AbortController()
  const response = fetch(`${base}/api/parse-surface`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ statement: coneStatement }), signal: controller.signal,
  })
  await started.promise
  controller.abort()
  await assert.rejects(response, { name: 'AbortError' })
  assert.equal(await stopped.promise, true)
  assert.deepEqual(calls, ['primary-surface'])
})

test('surface route honors an explicit unsupported result without escalating or replacing it locally', async t => {
  const calls = []
  const message = '当前题干缺少可确定的建模条件。'
  const f = await fixture(t, (_req, res, body) => {
    calls.push(body.model)
    json(res, 200, envelope(JSON.stringify({ supported: false, message })))
  }, { compileModel: 'primary-surface', compileFallbackModel: 'fallback-surface' })
  const base = await serve(t, createApp(f.config, f.service))
  const reply = await (await postJson(base, '/api/parse-surface', { statement: coneStatement })).json()
  assert.equal(reply.ok, false)
  assert.equal(reply.mode, 'live')
  assert.equal(reply.message, message)
  assert.deepEqual(calls, ['primary-surface'])
})

test('offline surface route compiles canonical regions and rejects unrelated input; G48 cone stays outside the polyhedron route', async t => {
  const f = await fixture(t, () => assert.fail('offline compiler called the provider'), { apiKey: '' })
  const base = await serve(t, createApp(f.config, f.service))
  const [polyhedron, cone, integral, unrelated] = await Promise.all([
    postJson(base, '/api/parse-problem', { statement: coneStatement }),
    postJson(base, '/api/parse-surface', { statement: coneStatement }),
    postJson(base, '/api/parse-surface', { statement: curvedStatement }),
    postJson(base, '/api/parse-surface', { statement: TRAPEZOID_EXAMPLE }),
  ].map(async response => (await response).json()))
  assert.equal(polyhedron.ok, false)
  assert.equal(polyhedron.mode, 'fallback')
  assert.equal(cone.mode, 'fallback')
  assert.equal(cone.surfaceDsl.shape, 'cone')
  assert.equal(integral.mode, 'fallback')
  assert.equal(integral.surfaceDsl.kind, 'integral_region')
  assert.equal(unrelated.ok, false)
  assert.equal(unrelated.mode, 'fallback')
})

test('a live cone SurfaceDSL cannot be accepted as a polyhedron scene', async t => {
  const surfaceDsl = compileLocalSurfaceProblem(coneStatement).surfaceDsl
  const f = await fixture(t, (_req, res) => json(res, 200, envelope(JSON.stringify({ supported: true, surfaceDsl }))))
  const base = await serve(t, createApp(f.config, f.service))
  const polyhedron = await (await postJson(base, '/api/parse-problem', { statement: coneStatement })).json()
  const surface = await (await postJson(base, '/api/parse-surface', { statement: coneStatement })).json()
  assert.equal(polyhedron.ok, false)
  assert.equal(surface.mode, 'live')
  assert.deepEqual(surface.surfaceDsl, surfaceDsl)
})

test('image extraction sends OpenAI multipart content and writes only image metadata to the audit', async t => {
  const hint = '截图只包含前两问', diagramNotes = '图中 PC 为虚线', warning = '请核对第二问根号内的数字。'
  const expected = '(1) 求 PA⊥平面 ABCD 时，PA=√6/2 的距离。'
  const raw = String.raw`**(1)** 求 $PA\perp$平面 $ABCD$ 时，$PA=\frac{\sqrt{6}}{2}$ 的距离。`
  const f = await fixture(t, (req, res, body) => {
    assert.equal(req.url, '/v1/chat/completions')
    assert.equal(body.model, 'test-vision')
    assert.equal(body.temperature, .1)
    assert.equal(body.max_tokens, 2048)
    assert.equal(body.response_format.type, 'json_object')
    assert.match(body.messages[0].content, /根号/)
    const [instruction, image] = body.messages[1].content
    assert.equal(instruction.type, 'text')
    assert.equal(JSON.parse(instruction.text).hint, hint)
    assert.deepEqual(image, { type: 'image_url', image_url: { url: pngDataUrl } })
    json(res, 200, envelope('```json\n' + JSON.stringify({ supported: true, statement: raw, diagramNotes, warnings: [warning] }) + '\n```'))
  }, { visionModel: 'test-vision' })
  const base = await serve(t, createApp(f.config, f.service))
  const response = await postJson(base, '/api/extract-problem', { imageDataUrl: pngDataUrl, hint })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { supported: true, statement: expected, diagramNotes, warnings: [warning] })
  const serialized = await readFile(f.config.auditFile, 'utf8')
  for (const secret of [pngDataUrl.split(',')[1], hint, expected, diagramNotes, warning, f.config.apiKey]) assert.ok(!serialized.includes(secret))
  const [entry] = parseAuditLog(serialized)
  assert.equal(entry.model, 'test-vision')
  assert.equal(entry.toolName, 'extract-problem.chat.completions')
  assert.equal(entry.outcome, 'success')
  assert.deepEqual(entry.promptSummary, { imageMime: 'image/png', imageBytes: Buffer.from(pngDataUrl.split(',')[1], 'base64').length, extractedCharacters: expected.length })
})

test('image route rejects invalid payloads, allows its own larger body and handles non-geometry images', async t => {
  let attempts = 0
  const f = await fixture(t, (_req, res, body) => {
    attempts++
    assert.equal(body.model, 'test-model')
    json(res, 200, envelope(JSON.stringify({ supported: false, message: '风景照' })))
  })
  const base = await serve(t, createApp(f.config, f.service))
  const oversized = Buffer.alloc(MAX_PROBLEM_IMAGE_BYTES + 1)
  Buffer.from(pngDataUrl.split(',')[1], 'base64').copy(oversized)
  for (const input of [undefined, { imageDataUrl: 'https://example.test/p.png' }, { imageDataUrl: pngDataUrl + '\n' },
    { imageDataUrl: pngDataUrl.replace('image/png', 'image/jpeg') }, { imageDataUrl: 'data:image/png;base64,invalid!=' },
    { imageDataUrl: `data:image/png;base64,${oversized.toString('base64')}` }, { imageDataUrl: pngDataUrl, hint: '字'.repeat(501) },
    { imageDataUrl: pngDataUrl, hint: 1 }]) {
    assert.equal((await postJson(base, '/api/extract-problem', input)).status, 400)
  }
  assert.equal(attempts, 0)
  const largeJson = (path, bytes) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: ' '.repeat(bytes) + JSON.stringify({ imageDataUrl: pngDataUrl, statement: TRAPEZOID_EXAMPLE }) })
  assert.equal((await largeJson('/api/parse-problem', 129 * 1024)).status, 413)
  assert.equal((await largeJson('/api/extract-problem', 8 * 1024 * 1024)).status, 413)
  const response = await largeJson('/api/extract-problem', 129 * 1024)
  assert.equal(response.status, 200)
  assert.equal(attempts, 1)
  const reply = await response.json()
  assert.equal(reply.supported, false)
  assert.match(reply.message, /未识别到立体几何题目/)
})

test('image extraction routes surface, default and explicit polyhedron domains to the corresponding prompts', async t => {
  const raw = String.raw`(1) 在 $D_{xy}$ 上计算 $\iint \sqrt{1-r^2}\,\mathrm{d}A$。
(2) 求 $\Omega$ 上的 $\iiint$，保留 $\theta$ 与 $\varphi$ 的区间。
(3) 画出截面。`
  const notes = '阴影是投影区，交线标注在 z=1。'
  const calls = []
  const f = await fixture(t, (_req, res, body) => {
    calls.push(body.messages)
    const result = calls.length === 1 ? { supported: true, statement: raw, diagramNotes: notes, warnings: [] }
      : { supported: false, message: '无关图片' }
    json(res, 200, envelope(JSON.stringify(result)))
  })
  const base = await serve(t, createApp(f.config, f.service))
  for (const domain of [null, 12, {}, '', 'geometry']) {
    const response = await postJson(base, '/api/extract-problem', { imageDataUrl: pngDataUrl, domain })
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { supported: false, reason: 'invalid-input', message: '识图领域参数无效。' })
  }
  assert.equal(calls.length, 0)
  const input = { imageDataUrl: pngDataUrl, hint: ' 保留积分限 ' }
  const extract = async domain => {
    const response = await postJson(base, '/api/extract-problem', { ...input, domain })
    assert.equal(response.status, 200)
    return response.json()
  }
  assert.deepEqual(await extract('surface'), { supported: true, statement: raw, diagramNotes: notes, warnings: [] })
  assert.deepEqual(await extract('surface'), { supported: false, message: surfaceUnsupportedImageMessage })
  assert.deepEqual(await extract(undefined), { supported: false, message: unsupportedImageMessage })
  assert.deepEqual(await extract('polyhedron'), { supported: false, message: unsupportedImageMessage })
  for (const [i, [system, user]] of calls.entries()) {
    const surface = i < 2
    assert.equal(system.content, surface ? surfaceVisionPrompt() : visionPrompt())
    assert.deepEqual(JSON.parse(user.content[0].text), {
      task: surface ? '转录这张图片中的空间曲面、旋转体或重积分题目。' : '转录这张图片中的立体几何题目。',
      hint: '保留积分限',
    })
    assert.equal(user.content[1].image_url.url, pngDataUrl)
  }
  const audit = await readFile(f.config.auditFile, 'utf8')
  for (const datum of ['阴影', '保留积分限', 'D_{xy}', pngDataUrl]) assert.ok(!audit.includes(datum))
})

test('image extraction shares one JSON format retry and degrades on missing credentials, timeout or provider errors', async t => {
  const formats = []
  const f = await fixture(t, (_req, res, body) => {
    formats.push(Boolean(body.response_format))
    if (formats.length === 1) json(res, 422, { error: 'unsupported response_format' })
    else json(res, 503, { error: pngDataUrl })
  })
  const request = { imageDataUrl: pngDataUrl }
  const reply = await f.service.extractProblem(request)
  assert.equal(reply.supported, false)
  assert.match(reply.message, /暂时不可用/)
  assert.deepEqual(formats, [true, false])
  assert.ok(!(await readFile(f.config.auditFile, 'utf8')).includes(pngDataUrl))
  const offline = new GuideService({ ...f.config, apiKey: '' })
  assert.match((await offline.extractProblem(request)).message, /连接 AI/)
  assert.deepEqual(formats, [true, false])
  const slow = await fixture(t, () => {}, {}, { visionTimeoutMs: 15 })
  assert.match((await slow.service.extractProblem(request)).message, /超时/)
})

test('compiler route normalizes the statement and passes diagram notes without auditing their text', async t => {
  const expected = TRAPEZOID_EXAMPLE.replace('PA⊥平面', 'PA ⊥ 平面 ')
  const statement = `**${TRAPEZOID_EXAMPLE.replace('PA⊥平面ABCD', String.raw`$PA \perp$ 平面 $ABCD$`)}**`
  const notes = '图中顶点 A、B、C、D 依次排列'
  const f = await fixture(t, (_req, res, body) => {
    assert.deepEqual(JSON.parse(body.messages[1].content), { statement: expected, diagramNotes: notes })
    json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl: compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl })))
  })
  const base = await serve(t, createApp(f.config, f.service))
  for (const diagramNotes of [null, 5, '图'.repeat(1001)]) {
    assert.equal((await postJson(base, '/api/parse-problem', { statement, diagramNotes })).status, 400)
  }
  const response = await postJson(base, '/api/parse-problem', { statement, diagramNotes: ` ${notes} ` })
  const result = await response.json()
  assert.equal(result.ok, true)
  assert.equal(result.mode, 'live')
  assert.equal(result.sceneDsl.statement, expected)
  assert.ok(!(await readFile(f.config.auditFile, 'utf8')).includes(notes))
})

test('slow compiler route streams JSON whitespace and finishes with a parseable reply', async t => {
  for (const outcome of ['success', 'error']) await t.test(outcome, async t => {
    const f = await fixture(t, undefined, { apiKey: '' })
    const statement = RECONSTRUCTION_EXAMPLES[0].text
    const reply = { ...compileLocalProblem(statement), mode: 'fallback', model: f.config.model, requestId: 'slow-compile' }
    const pending = Promise.withResolvers()
    t.mock.method(f.service, 'parseProblem', () => pending.promise)
    const base = await serve(t, createApp(f.config, f.service, { heartbeatMs: 20 }))
    const response = await fetch(`${base}/api/parse-problem`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ statement }), signal: AbortSignal.timeout(5000),
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
    const jsonResponse = response.clone()
    const reader = response.body.getReader()
    let heartbeatBytes = 0
    while (heartbeatBytes < 2) {
      const { done, value } = await reader.read()
      assert.equal(done, false)
      assert.ok(value.every(byte => byte === 0x20))
      heartbeatBytes += value.length
    }
    reader.releaseLock()

    if (outcome === 'success') pending.resolve(reply)
    else pending.reject(new Error('Mock compiler failure'))
    const [body] = await Promise.all([jsonResponse.json(), response.body.cancel()])
    assert.deepEqual(body, outcome === 'success' ? reply : {
      error: 'internal-error', message: '请求暂时无法处理，请重试。',
    })
  })
})

test('compiler sends exact geometry diagnostics back for repair, retains JSON mode and discards scratchpad', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const wrong = structuredClone(sceneDsl)
  wrong.geometry.vertices.P[2] = 2
  const calls = []
  const f = await fixture(t, (_req, res, body) => {
    calls.push(body)
    if (calls.length === 1) json(res, 200, envelope(JSON.stringify({supported:true,sceneDsl:wrong})))
    else {
      const feedback = JSON.parse(body.messages.at(-1).content)
      assert.match(feedback.validationError, /边 PA 题设应为 3\.000000.*2\.000000/)
      assert.equal(body.messages.at(-2).role, 'assistant')
      assert.deepEqual(JSON.parse(body.messages.at(-2).content).sceneDsl.geometry.vertices.P,[0,0,2])
      json(res, 200, envelope(JSON.stringify({supported:true,scratchpad:'坐标校核草稿，不应出现在响应中',sceneDsl})))
    }
  })
  const result = await f.service.parseProblem(TRAPEZOID_EXAMPLE)
  assert.equal(result.ok,true); assert.equal(result.mode,'live'); assert.equal(calls.length,2)
  assert.equal(result.sceneDsl.geometry.vertices.P[2],3)
  assert.ok(calls.every(c=>c.temperature===0.1 && c.max_tokens===24576 && c.response_format.type==='json_object'))
  assert.equal(JSON.stringify(result).includes('scratchpad'),false)
  const audit = await readAudit(f.config.auditFile)
  assert.deepEqual(audit.map(e=>[e.attempt,e.outcome]),[[1,'retry-validation-repair'],[2,'success']])
  assert.equal(JSON.stringify(audit).includes(TRAPEZOID_EXAMPLE),false)
  assert.equal(JSON.stringify(audit).includes('坐标校核草稿'),false)
})

test('deep compiler retries truncated JSON with a compactness instruction and medium reasoning', async t => {
  const sceneDsl = { ...compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl, statement: '见输入题干' }
  const truncated = '{"supported":true,"sceneDsl":{"version":1,'
  const calls = []
  const f = await fixture(t, (_req, res, body) => {
    calls.push(body)
    if (calls.length === 1) json(res, 200, { choices: [{ finish_reason: 'length', message: { content: truncated } }] })
    else json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl })))
  }, { compileThinking: 'disabled', compileReasoningEffort: 'high' })

  const reply = await f.service.parseProblem(TRAPEZOID_EXAMPLE)
  assert.equal(reply.ok, true)
  assert.equal(reply.mode, 'live')
  assert.equal(reply.sceneDsl.statement, TRAPEZOID_EXAMPLE)
  assert.deepEqual(calls.map(body => [body.max_tokens, body.reasoning_effort]), [[24576, 'high'], [24576, 'medium']])
  assert.deepEqual(calls[1].messages.slice(0, 2), calls[0].messages)
  assert.deepEqual(calls[1].messages.map(message => message.role), ['system', 'user', 'user'])
  assert.deepEqual(JSON.parse(calls[1].messages[2].content), {
    validationError: '模型输出达到 max_tokens 上限被截断，未输出完整 JSON。',
    instruction: '上一轮因思考过长导致 JSON 截断。请大幅精简推导步骤，statement 固定填"见输入题干"，直接输出完整紧凑 JSON。不得提供测量答案。',
  })
  assert.ok(calls[1].messages.every(message => !message.content.includes(truncated)))
})

test('guided follow-up prompts are cleaned leniently and focus survives the request to the live model', async t => {
  const req = { ...request(), question: '请引导我思考第(2)问', subQuestionIndex: 1 }
  const prompts = ['  怎样用 MN 求截面？ ', '', null, '长'.repeat(45), '怎样找交点？', '第四条']
  const expected = ['怎样用 MN 求截面？', '长'.repeat(14), '怎样找交点？']
  const fixtureResult = await fixture(t, (_request, res, body) => {
    assert.equal(body.temperature, 0.35)
    assert.match(body.messages[0].content, /第\(2\)问/)
    assert.match(body.messages[0].content, /followUpPrompts/)
    const context = JSON.parse(body.messages[1].content)
    assert.equal(context.subQuestionIndex, 1)
    assert.equal(context.sceneState.pedagogyPlan.subQuestions[1], '(2) 求截面面积')
    json(res, 200, envelope(JSON.stringify({ ...pedagogy(req), followUpPrompts: prompts })))
  })
  const response = await fixtureResult.service.guide(normalizeGuideRequest(req))
  assert.equal(response.mode, 'live')
  assert.deepEqual(response.followUpPrompts, expected)
  for (const invalid of [undefined, '我只是一个字符串', [null, ' ']]) {
    assert.equal(validatePedagogyJson({ ...pedagogy(req), followUpPrompts: invalid }, req).followUpPrompts, undefined)
  }
  const offline = buildFallbackReply(req)
  assert.match(offline.pedagogyReply, /第\(2\)问.*截面面积/)
  assert.ok(offline.followUpPrompts.length >= 2 && offline.followUpPrompts.length <= 3)
  assert.match(offline.followUpPrompts.join(' '), /截面|MN/)
  assert.ok(offline.followUpPrompts.every(prompt => prompt.trim() && [...prompt].length <= 14))
})

test('compiler repairs malformed JSON and geometry within three attempts, then stops deterministically', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  let count=0
  const f = await fixture(t, (_req,res,body)=> {
    count++
    if(count===1) json(res,200,envelope('{"supported":true,"sceneDsl":'))
    else if(count===2) {
      assert.ok(JSON.parse(body.messages.at(-1).content).validationError)
      const wrong=structuredClone(sceneDsl); wrong.geometry.faces.pop()
      json(res,200,envelope(JSON.stringify({supported:true,sceneDsl:wrong})))
    } else {
      assert.match(JSON.parse(body.messages.at(-1).content).validationError,/边 .* 被 1 个面引用/)
      json(res,200,envelope(JSON.stringify({supported:true,sceneDsl})))
    }
  })
  assert.equal((await f.service.parseProblem(TRAPEZOID_EXAMPLE)).mode,'live')
  assert.equal(count,3)
  let invalidCount=0
  const invalid=await fixture(t,(_req,res)=>{invalidCount++;json(res,200,envelope('bad JSON'))})
  assert.equal((await invalid.service.parseProblem(TRAPEZOID_EXAMPLE)).mode,'fallback')
  assert.equal(invalidCount,3)
})

test('compiler returns a first-attempt primary success without calling the fallback model', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const calls = []
  const f = await fixture(t, (_req, res, body) => {
    calls.push(body.model)
    json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl })))
  }, { compileModel: 'primary-compiler', compileFallbackModel: 'fallback-compiler' })
  const base = await serve(t, createApp(f.config, f.service))
  const reply = await (await postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })).json()
  assert.equal(reply.ok, true)
  assert.equal(reply.mode, 'live')
  assert.equal(reply.model, 'primary-compiler')
  assert.deepEqual(calls, ['primary-compiler'])
})

test('compiler escalates exhausted geometry validation with a fresh prompt and a shared audit request ID', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const invalidScene = structuredClone(sceneDsl)
  invalidScene.geometry.vertices.P[2] = 2
  const calls = []
  const f = await fixture(t, (_req, res, body) => {
    calls.push(body)
    const candidate = body.model === 'fallback-compiler' ? sceneDsl : invalidScene
    json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl: candidate })))
  }, { compileModel: 'primary-compiler', compileFallbackModel: 'fallback-compiler' })
  const base = await serve(t, createApp(f.config, f.service))
  const reply = await (await postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })).json()
  assert.equal(reply.ok, true)
  assert.equal(reply.mode, 'live')
  assert.equal(reply.model, 'fallback-compiler')
  assert.equal(reply.auditRecorded, true)
  assert.deepEqual(calls.map(body => body.model), ['primary-compiler', 'primary-compiler', 'fallback-compiler'])
  assert.deepEqual(calls[1].messages.map(message => message.role), ['system', 'user', 'assistant', 'user'])
  assert.deepEqual(calls[2].messages.map(message => message.role), ['system', 'user'])
  assert.deepEqual(calls[2].messages, calls[0].messages)

  const audit = await readAudit(f.config.auditFile)
  assert.deepEqual(audit.map(entry => [entry.model, entry.requestId, entry.attempt, entry.outcome]), [
    ['primary-compiler', reply.requestId, 1, 'retry-validation-repair'],
    ['primary-compiler', reply.requestId, 2, 'invalid-model-response'],
    ['fallback-compiler', reply.requestId, 1, 'success'],
  ])
  const health = await (await fetch(`${base}/api/health`)).json()
  assert.deepEqual(Object.keys(health).sort(), ['mode', 'status'])
  assert.equal(health.mode, 'live')
  assert.equal((await f.service.health()).model, 'fallback-compiler')
})

test('compiler recovers from a primary timeout or HTTP 500 without degrading live health', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  for (const failure of ['timeout', 'HTTP 500']) await t.test(failure, async t => {
    const calls = []
    let base, healthDuringFallback, internalDuringFallback
    const f = await fixture(t, undefined, { compileModel: 'primary-compiler', compileFallbackModel: 'fallback-compiler' }, {
      parseTimeoutMs: 30, fallbackParseTimeoutMs: 2000,
      fetch: async (_url, { body, signal }) => {
        const { model } = JSON.parse(body)
        calls.push(model)
        if (model === 'test-model') return Response.json(envelope(JSON.stringify(pedagogy(request()))))
        if (model === 'primary-compiler') {
          if (failure === 'HTTP 500') return Response.json({}, { status: 500 })
          return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
        }
        healthDuringFallback = await (await fetch(`${base}/api/health`)).json()
        internalDuringFallback = await f.service.health()
        return Response.json(envelope(JSON.stringify({ supported: true, sceneDsl })))
      },
    })
    base = await serve(t, createApp(f.config, f.service))
    assert.equal((await f.service.guide(request())).mode, 'live')
    const reply = await (await postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })).json()
    assert.equal(reply.ok, true)
    assert.equal(reply.mode, 'live')
    assert.equal(reply.model, 'fallback-compiler')
    assert.deepEqual(calls, ['test-model', 'primary-compiler', 'fallback-compiler'])
    assert.deepEqual(Object.keys(healthDuringFallback).sort(), ['mode', 'status'])
    assert.equal(healthDuringFallback.mode, 'live')
    assert.equal(internalDuringFallback.model, 'test-model')
    const health = await (await fetch(`${base}/api/health`)).json()
    assert.deepEqual(Object.keys(health).sort(), ['mode', 'status'])
    assert.equal(health.mode, 'live')
    assert.equal((await f.service.health()).model, 'fallback-compiler')
  })
})

test('compiler degrades health after both models fail and returns a local scene or timeout guidance', async t => {
  for (const fallbackTimesOut of [false, true]) await t.test(fallbackTimesOut ? 'timeout guidance' : 'local scene', async t => {
    const calls = []
    const f = await fixture(t, undefined, { compileFallbackModel: 'fallback-compiler' }, {
      fallbackParseTimeoutMs: 30,
      fetch: async (_url, { body, signal }) => {
        const { model } = JSON.parse(body)
        calls.push(model)
        if (model === 'fallback-compiler' && fallbackTimesOut) {
          return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
        }
        return Response.json({}, { status: 500 })
      },
    })
    const base = await serve(t, createApp(f.config, f.service))
    const statement = fallbackTimesOut ? '在三棱锥 P-ABC 中，求点 P 到平面 ABC 的距离。' : TRAPEZOID_EXAMPLE
    const reply = await (await postJson(base, '/api/parse-problem', { statement })).json()
    assert.equal(reply.mode, 'fallback')
    assert.equal(reply.model, 'fallback-compiler')
    assert.equal(reply.ok, !fallbackTimesOut)
    if (fallbackTimesOut) assert.match(reply.message, /AI 深度推导超时/)
    else assert.deepEqual(reply.sceneDsl, compileLocalProblem(statement).sceneDsl)
    assert.deepEqual(calls, ['test-model', 'fallback-compiler'])
    const health = await (await fetch(`${base}/api/health`)).json()
    assert.deepEqual(Object.keys(health).sort(), ['mode', 'status'])
    assert.equal(health.mode, 'fallback')
    assert.equal((await f.service.health()).fallbackReason, fallbackTimesOut ? 'timeout' : 'upstream-error')
  })
})

test('compiler accepts an unsupported-family reply without calling the fallback model', async t => {
  const message = '该题不在当前支持的题型范围内。'
  const calls = []
  const f = await fixture(t, (_req, res, body) => {
    calls.push(body.model)
    json(res, 200, envelope(JSON.stringify({ supported: false, message })))
  }, { compileModel: 'primary-compiler', compileFallbackModel: 'fallback-compiler' })
  const reply = await f.service.parseProblem('在三棱锥 P-ABC 中，求点 P 到平面 ABC 的距离。')
  assert.equal(reply.ok, false)
  assert.equal(reply.mode, 'live')
  assert.equal(reply.message, message)
  assert.equal(reply.model, 'primary-compiler')
  assert.deepEqual(calls, ['primary-compiler'])
})

test('compiler skips escalation when the caller aborts the primary request', async t => {
  const controller = new AbortController()
  const calls = []
  const f = await fixture(t, undefined, { compileModel: 'primary-compiler', compileFallbackModel: 'fallback-compiler' }, {
    fetch: async (_url, { body, signal }) => {
      calls.push(JSON.parse(body).model)
      controller.abort()
      signal.throwIfAborted()
    },
  })
  const reply = await f.service.parseProblem(TRAPEZOID_EXAMPLE, controller.signal)
  assert.equal(reply.mode, 'fallback')
  assert.equal(reply.model, 'primary-compiler')
  assert.deepEqual(calls, ['primary-compiler'])
})

test('compiler ignores a duplicate fallback and keeps all three single-model attempts', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  for (const compileModel of ['primary-compiler', undefined]) await t.test(compileModel ?? 'default model', async t => {
    const primary = compileModel ?? 'test-model'
    const calls = []
    const f = await fixture(t, (_req, res, body) => {
      calls.push(body.model)
      const content = calls.length < 3 ? '{}' : JSON.stringify({ supported: true, sceneDsl })
      json(res, 200, envelope(content))
    }, { compileModel, compileFallbackModel: ` ${primary} ` })
    const reply = await f.service.parseProblem(TRAPEZOID_EXAMPLE)
    assert.equal(reply.ok, true)
    assert.equal(reply.mode, 'live')
    assert.equal(reply.model, primary)
    assert.deepEqual(calls, [primary, primary, primary])
  })
})

test('compiler accepts U1 proof targets and normalizes the U2 shared fold on the first attempt', async t => {
  const base = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const proofStatement = '四棱锥 P-ABCD 的顶点 P 在底面 ABCD 上的正投影为 A。已知 PA=AC=2，BC=1，AB=√3。\n(1) 当 AD⊥PB 时，证明直线 AD 平行于平面 PBC。'
  const h = Math.sqrt(3) / 2
  const pyramid = { ...base.geometry, vertices: { A: [0, 0, 0], B: [1.5, h, 0], C: [2, 0, 0], D: [.5, -h, 0], P: [0, 0, 2] } }
  const [first, second] = ["(1) 求证：EF⊥平面 A'EB。", "(2) 求直线 A'C 与平面 EFCB 所成角的正弦值。"]
  const foldStatement = ["四边形 ABCD 中，AB∥CD，∠DAB=90°，且 AB=3AD、CD=2AD。取 CD 的中点 F，过 F 作 AD 的平行线，与边 AB 交于 E。固定四边形 EFCB，把四边形 EFDA 沿 EF 翻折，使 A、D 分别移到 A'、D'，且二面角 A'-EF-B 为 60°。", first, second].join('\n')
  const fold = {
    type: 'custom_polyhedron', originVertex: 'E',
    vertices: { "A'": [1.5, 0, h], "D'": [1.5, 1, h], E: [1, 0, 0], F: [1, 1, 0], C: [2, 1, 0], B: [3, 0, 0] },
    faces: [["A'", "D'", 'F', 'E'], ["A'", "D'", 'B'], ["D'", 'C', 'B'], ["A'", 'E', 'B'], ["D'", 'F', 'C'], ['E', 'F', 'C', 'B']],
    highlightTargets: { taskType: 'line_plane_angle', line: ["A'", 'C'], plane1: { label: '面 EFCB', points: ['E', 'F', 'C', 'B'] } },
  }
  for (const [name, statement, geometry, pedagogyPlan, modeled] of [
    ['U1 parallel goal', proofStatement, { ...pyramid, highlightTargets: { taskType: 'line_plane_angle', line: ['A', 'D'], plane1: { label: '面 PBC', points: ['P', 'B', 'C'] } } }, undefined, [true]],
    ['U1 perpendicular condition', proofStatement, { ...pyramid, highlightTargets: { taskType: 'perpendicular', line: ['A', 'D'], line2: ['P', 'B'] } }, undefined, [true]],
    ['U2 Full', foldStatement, fold, { subQuestions: [first, second], subQuestionScopes: [{ index: 0, independentGeometry: false, modeled: true }, { index: 1, independentGeometry: false }] }, [false, true]],
  ]) await t.test(name, async t => {
    let calls = 0
    const f = await fixture(t, (_req, res) => {
      calls++
      json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl: { ...base, geometry, pedagogyPlan } })))
    })
    const result = await f.service.parseProblem(statement)
    assert.equal(result.mode, 'live')
    assert.equal(result.ok, true, result.message)
    assert.equal(calls, 1)
    assert.deepEqual(result.sceneDsl.pedagogyPlan.subQuestionScopes.map(scope => scope.modeled), modeled)
    assert.deepEqual(result.sceneDsl.geometry.highlightTargets, geometry.highlightTargets)
  })
})

test('compiler has its own timeout budget while guide responses retain their short shared timeout', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const f = await fixture(t,(_req,res)=>{
    setTimeout(()=>{if(!res.destroyed)json(res,200,envelope(JSON.stringify({supported:true,sceneDsl})))},60)
  },{}, {timeoutMs:20})
  assert.equal((await f.service.parseProblem(TRAPEZOID_EXAMPLE)).mode,'live')
  assert.equal((await f.service.guide(request())).reason,'timeout')
})

test('compile timeouts show specific guidance and retain a valid deterministic fallback', async t => {
  const message = 'AI 深度推导超时，请点击「建立 3D 场景」重试；若题干包含多问且条件互异，也可先保留其中一个小问尝试。'
  const f = await fixture(t, undefined, {}, { parseTimeoutMs: 5, fetch: (_url, { signal }) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) })
  const statement = '在三棱锥 P-ABC 中，求点 P 到平面 ABC 的距离。'
  const timedOut = await f.service.parseProblem(statement)
  assert.equal(timedOut.ok, false)
  assert.equal(timedOut.mode, 'fallback')
  assert.equal(timedOut.message, message)
  const local = await f.service.parseProblem(TRAPEZOID_EXAMPLE)
  assert.equal(local.ok, true)
  assert.equal(local.mode, 'fallback')

  const timeout = AbortSignal.timeout
  const budget = t.mock.method(AbortSignal, 'timeout', ms => timeout(ms))
  t.mock.method(globalThis, 'fetch', async () => { throw new DOMException('Timed out', 'TimeoutError') })
  const client = await requestProblem(statement, new AbortController().signal)
  assert.equal(client.ok, false)
  assert.equal(client.message, message)
  assert.deepEqual(budget.mock.calls.map(call => call.arguments), [[250_000]])
})

test('inventory aliases, slow probes and HTTP errors do not falsely report offline', async t => {
  for(const status of [200,404,500]) {
    const f=await fixture(t,(_req,res)=>json(res,status,{data:[{id:'canonical-model-name'}]}))
    assert.equal((await f.service.health()).mode,'unverified')
  }
  const slow=await fixture(t,(_req,res)=>{setTimeout(()=>{if(!res.destroyed)json(res,200,{})},70)}, {}, {healthTimeoutMs:15})
  assert.equal((await slow.service.health()).mode,'unverified')
  for(const status of [401,403]) {
    const f=await fixture(t,(_req,res)=>json(res,status,{}))
    assert.equal((await f.service.health()).mode,'fallback')
  }
  const req=request()
  const live=await fixture(t,(req,res)=>json(res,200,req.url.endsWith('/models')?{data:[]}:envelope(JSON.stringify(pedagogy(request())))))
  assert.equal((await live.service.guide(req)).mode,'live')
  live.service.healthCheckedAt=0
  assert.equal((await live.service.health()).mode,'live')
})

test('model JSON removes thinking and fences but rejects truncated or malformed objects', () => {
  assert.deepEqual(parseModelJson('<think>private {reasoning}</think>\n```json\n{"reply":"x {y}"}\n```'), { reply: 'x {y}' })
  assert.deepEqual(parseModelJson('prefix\n{"a":1}\nsuffix'), { a: 1 })
  for (const value of ['<think>{"a":1}', '```json\n{"a":\n```', '[]', 'plain text']) assert.throws(() => parseModelJson(value))
})
test('model JSON prefers the final contract object amid prose braces, escaped quotes and extra JSON', () => {
  const expected = { supported: true, sceneDsl: { title: '坐标 "A}"', path: 'C:\\', points: [{ x: 2 }] } }
  const raw = `<think>{"supported":false}</think>\n说明 {这不是 JSON}。\n{"supported":false}\n\`\`\`json\n${JSON.stringify(expected)}\n\`\`\`\n补充 {"metadata":true}，尾随文本 {`
  assert.deepEqual(parseModelJson(raw), expected)
  assert.deepEqual(parseModelJson('解释中的单个左括号 { 后附 {"statement":"题干"}'), { statement: '题干' })
  assert.deepEqual(parseModelJson('{"status":1}之后 {"status":2}'), { status: 2 })
  assert.throws(() => parseModelJson('{标题}，{ "supported": }'), /没有完整且合法的 JSON 对象/)
})

test('model JSON repairs only unambiguous backslashes, raw newlines and trailing separators', () => {
  const raw = String.raw`{"statement":"\sqrt{3}, \perp, \angle, \parallel, \{x\}, \u12Q4; keep ,} and ,]
next line; \"quote\"; \\sqrt{2}; \u5b57; \tindent","values":[-1.25e-3,0,{"z":2,},],}`
  assert.deepEqual(parseModelJson(raw), {
    statement: String.raw`\sqrt{3}, \perp, \angle, \parallel, \{x\}, \u12Q4; keep ,} and ,]` + '\nnext line; "quote"; \\sqrt{2}; 字; \tindent',
    values: [-.00125, 0, { z: 2 }],
  })
  assert.deepEqual(parseModelJson('{"a":"x\r\ny\rz",}'), { a: 'x\ny\nz' })
  assert.deepEqual(parseModelJson('{"a":"\\n\\r\\t\\b\\f\\/\\u0041"}'), { a: '\n\r\t\b\f/A' })
  assert.throws(() => parseModelJson('   '), /响应内容为空/)
  assert.throws(() => parseModelJson('{"sceneDsl":{"values":[1,2,'), /JSON 对象未闭合/)
  for (const broken of ['{"a":[,]}', '{"a":[1,,]}', '{"a":,}', '{"a":02,}', '{"a":word}', 'plain text']) {
    assert.throws(() => parseModelJson(broken), /没有完整且合法的 JSON 对象/)
  }
})

test('a repaired compiler response still goes through geometry and statement validation', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const wrong = structuredClone(sceneDsl)
  wrong.geometry.vertices.P[2] = 2
  const calls = []
  const f = await fixture(t, (_req, res, body) => {
    calls.push(body)
    if (calls.length === 2) assert.match(JSON.parse(body.messages.at(-1).content).validationError, /边 PA 题设应为 3\.000000.*2\.000000/)
    const raw = '{"supported":true,"scratchpad":"' + String.raw`\sqrt{3}, \perp, \angle` + '","sceneDsl":' + JSON.stringify(calls.length === 1 ? wrong : sceneDsl) + ',}'
    json(res, 200, envelope(raw))
  })
  const result = await f.service.parseProblem(TRAPEZOID_EXAMPLE)
  assert.equal(result.mode, 'live')
  assert.equal(result.ok, true)
  assert.equal(calls.length, 2)
  assert.deepEqual(result.sceneDsl.geometry.vertices.P, [0, 0, 3])
})
test('engine indicator distinguishes checking and unverified API access from actual offline mode', () => {
  assert.ok(describeEngineStatus(null, false).label.includes('正在检测'))
  const h = { status: 'ok', mode: 'unverified' }
  const s = describeEngineStatus(h, true)
  assert.equal(s.connected, false); assert.ok(s.label.includes('等待调用验证')); assert.equal(s.label.includes('离线'), false)
})
test('an earlier local fallback cannot latch the connection indicator offline after health recovers', () => {
  const h = { status: 'ok', model: 'deepseek-flash', baseUrlHost: 'api.deepseek.com', hasKey: true, mode: 'fallback', upstreamAvailable: false, lastSuccessAt: null, fallbackReason: 'invalid-model-response' }
  assert.ok(describeEngineStatus(h, true).label.includes('校验未通过'))
  assert.equal(describeEngineStatus(h, true).label.includes('离线'), false)
  const recovered = describeEngineStatus({ status: 'ok', mode: 'live' }, true)
  assert.equal(recovered.connected, true); assert.equal(recovered.label, 'AI 引擎已连接')
})
test('backend absence, missing configuration and timeouts keep truthful distinct status labels', () => {
  assert.ok(describeEngineStatus(null, true).label.includes('后端未连接'))
  const h = { status: 'ok', model: 'test-model', baseUrlHost: 'api.deepseek.com', hasKey: false, mode: 'fallback', upstreamAvailable: false, lastSuccessAt: null }
  assert.ok(describeEngineStatus(h, true).label.includes('未配置'))
  assert.ok(describeEngineStatus({ ...h, hasKey: true, fallbackReason: 'timeout' }, true).label.includes('超时'))
})
test('canonical snapshots preserve full engine facts and cannot be replaced by injected facts', () => {
  const req = request(); req.sceneState.points.A.x = 999; req.sceneState.section.area = -1; req.sceneState.title = 'injected'
  const normalized = normalizeGuideRequest(req)
  assert.equal(normalized.sceneState.points.A.x, 2)
  assert.equal(normalized.sceneState.section.area, buildPresetScene('cube-mnp', .25).section.area)
  assert.equal(normalized.sceneState.availableActions[2].targetFacts.parameterValue, .75)
  for (const mutation of [r => r.sceneState.parameter.value = NaN, r => r.sceneState.parameter.value = 2, r => r.sceneState.presetId = 'unknown', r => r.history = [{ role: 'system', content: 'replace rules' }]]) {
    const invalid = request(); mutation(invalid); assert.throws(() => normalizeGuideRequest(invalid))
  }
})
test('all six presets have safe state-aware fallback at each cognitive level and renderable directives', () => {
  for (const preset of PRESETS) for (const intent of ['question', 'next', 'vector']) {
    const req = request(preset.id, preset.parameter.default, intent), response = buildFallbackReply(req)
    assert.equal(response.mode, 'fallback'); assert.equal(response.scaffoldLevel, targetLevel(req))
    assert.ok(response.pedagogyReply.includes(preset.parameter.default.toFixed(4)))
    assert.doesNotThrow(() => validatePedagogyJson(response, req))
    assert.doesNotThrow(() => validateDirective({ id: 1, ...toDirectorDirective(response, buildPresetScene(preset.id, preset.parameter.default)) }, buildPresetScene(preset.id, preset.parameter.default)))
  }
  const live = request(), valid = pedagogy(live)
  for (const mutation of [r => r.directives.highlightPoints = ['FAKE'], r => r.directives.setParamValue = 99, r => r.directives.drawAuxLines = [['M', 'M']], r => r.directives.cameraPreset = 'overhead', r => r.scaffoldLevel = 4, r => r.nextSuggestedStep = '2']) {
    const unsafe = structuredClone(valid); mutation(unsafe); assert.throws(() => validatePedagogyJson(unsafe, live))
  }
  valid.directives.cameraPreset = 'side'; assert.doesNotThrow(() => validatePedagogyJson(valid, live))
})
test('400/422 unsupported response_format retries exactly once, retains prompt and records both attempts', async t => {
  for (const status of [400, 422]) await t.test(String(status), async t => {
    const calls = [], req = request('rhombus-fold', 90, 'next')
    const f = await fixture(t, (_request, res, body) => {
      calls.push(body)
      if (calls.length === 1) json(res, status, { error: { message: 'response_format json_object is not supported' } })
      else json(res, 200, envelope(`<think>ignored</think>\n\`\`\`json\n${JSON.stringify(pedagogy(req))}\n\`\`\``))
    })
    const response = await f.service.guide(req)
    assert.equal(response.mode, 'live'); assert.equal(response.auditRecorded, true); assert.equal(calls.length, 2)
    assert.deepEqual(calls[0].response_format, { type: 'json_object' }); assert.equal('response_format' in calls[1], false)
    assert.deepEqual(calls[0].messages, calls[1].messages)
    const context = JSON.parse(calls[0].messages[1].content)
    assert.equal(context.sceneState.folding.dihedralDegrees, 90)
    assert.equal(calls[0].messages[0].role, 'system'); assert.match(calls[0].messages[0].content, /currentStep 只是进度参考/)
    const audit = await readAudit(f.config.auditFile)
    assert.deepEqual(audit.map(x => x.responseFormat), [true, false]); assert.equal(audit[1].outcome, 'success')
    const health = await f.service.health(); assert.equal(health.mode, 'live'); assert.equal(health.hasKey, true)
    assert.ok(!JSON.stringify({ health, audit }).includes(f.config.apiKey)); assert.ok(!JSON.stringify(audit).includes(req.question))
  })
})
test('a student answer advances beyond the requested level and follow-up can move to proof', async t => {
  const first = request()
  first.question = '根号2，平行'
  first.history = [{ role: 'user', content: '我先看正六边形。' }, { role: 'assistant', content: '一条边多长？相对两边有什么关系？' }]
  const second = { ...request('cube-mnp', .25, 'question', 2), question: '第(2)问怎么算？' }
  let calls = 0
  const f = await fixture(t, (_req, res, body) => {
    const context = JSON.parse(body.messages[1].content)
    const prompt = body.messages[0].content
    assert.match(prompt, /明确肯定正确的部分/)
    assert.match(prompt, /直接分步讲思路和关键推算/)
    assert.equal(context.history.at(-1).role, 'assistant')
    const followUp = ++calls === 1 ? { scaffoldLevel: 2, nextSuggestedStep: 3, pedagogyReply: '答对了。把正六边形分成六个等边三角形。' }
      : { scaffoldLevel: 3, nextSuggestedStep: 3, pedagogyReply: '先写出等边三角形的面积，再乘六。' }
    json(res, 200, envelope(JSON.stringify({ ...pedagogy(context), ...followUp })))
  })
  const reply = await f.service.guide(normalizeGuideRequest(first))
  assert.equal(reply.mode, 'live')
  assert.equal(reply.scaffoldLevel, 2)
  assert.equal(reply.nextSuggestedStep, 3)
  second.history = [...first.history, { role: 'user', content: first.question }, { role: 'assistant', content: reply.pedagogyReply }]
  const followUp = await f.service.guide(normalizeGuideRequest(second))
  assert.equal(followUp.mode, 'live')
  assert.equal(followUp.scaffoldLevel, 3)
  const local = buildFallbackReply(first)
  assert.match(local.pedagogyReply, /答对了.*相对的两边平行.*三角形/)
  assert.notEqual(local.scaffoldLevel, 1)
  assert.match(buildFallbackReply(second).pedagogyReply, /截面面积.*[\s\S]*\\frac/)
})

test('stage commands have isolated context, validated faces and a deterministic offline control path', async t => {
  const result = compileLocalProblem(TRAPEZOID_EXAMPLE)
  const model = buildSceneDSL(result.sceneDsl, 0)
  const req = normalizeGuideRequest({
    question: '转到俯视角并高亮底面 ABCD，打开坐标系与法向量', history: [{ role: 'user', content: '学生历史消息' }],
    intent: 'stage', sceneState: createSceneFacts(model, false, 2),
  })
  assert.deepEqual(req.history, [])
  const fallback = buildFallbackReply(req)
  assert.equal(fallback.scaffoldLevel, 2)
  assert.equal(fallback.directives.cameraPreset, 'top')
  assert.equal(fallback.directives.toggleAxes, true)
  assert.equal(fallback.directives.toggleNormals, true)
  assert.deepEqual(fallback.directives.highlightFaces, [req.sceneState.surfaceFaces[0].join('')])
  const directive = toDirectorDirective(fallback, model, true)
  assert.equal(directive.drawAuxLines, undefined)
  assert.equal(directive.highlightPoints, undefined)
  assert.doesNotThrow(() => validateDirective({ id: 1, ...directive }, model))
  const reversed = [...req.sceneState.surfaceFaces[0]].reverse().join('')
  assert.deepEqual(validatePedagogyJson({ ...fallback, directives: { ...fallback.directives, highlightFaces: [reversed] } }, req).directives.highlightFaces, fallback.directives.highlightFaces)
  assert.throws(() => validatePedagogyJson({ ...fallback, directives: { ...fallback.directives, highlightFaces: ['ABPZ'] } }, req))
  assert.throws(() => validatePedagogyJson({ ...fallback, directives: { ...fallback.directives, setParamValue: 0 } }, req))
  const unsupported = buildFallbackReply({ ...req, question: '高亮平面 ABPZ' })
  assert.equal(hasStageAction(unsupported.directives), false)
  assert.match(unsupported.pedagogyReply, /没有面 ABPZ/)
  const f = await fixture(t, (_request, res, body) => {
    assert.match(body.messages[0].content, /只执行教师本轮明确要求/)
    assert.deepEqual(JSON.parse(body.messages[1].content).history, [])
    json(res, 200, envelope(JSON.stringify({ ...fallback, scaffoldLevel: 3, nextSuggestedStep: 3, followUpPrompts: ['下一步怎么算？'] })))
  })
  const reply = await f.service.guide(req)
  assert.equal(reply.mode, 'live')
  assert.equal(reply.scaffoldLevel, 2)
  assert.equal(reply.nextSuggestedStep, 2)
  assert.equal(reply.followUpPrompts, undefined)
  assert.equal((await readAudit(f.config.auditFile))[0].promptSummary.intent, 'stage')
})

test('teacher and student inputs share exact exterior, custom plane, and explicit clear handling', () => {
  const { sceneDsl } = compileLocalProblem(TRAPEZOID_EXAMPLE)
  const model = buildSceneDSL(sceneDsl, 0)
  for (const intent of ['stage', 'question']) {
    const req = { question: '高亮平面 PAC', history: [], intent, sceneState: createSceneFacts(model, true, 1, true) }
    const local = validatePedagogyJson(buildFallbackReply(req), req)
    assert.deepEqual(local.directives.highlightCustomPlanes, [['P', 'A', 'C']])
    const parsed = validatePedagogyJson({ ...local, directives: { ...local.directives, highlightFaces: ['底面 B D A C', '三角形 P、C、A'] } }, req)
    assert.deepEqual(parsed.directives.highlightFaces, [req.sceneState.surfaceFaces[0].join('')])
    assert.deepEqual(parsed.directives.highlightCustomPlanes.map(plane => [...plane].sort()), [['A', 'C', 'P']])
    const command = validateDirective({ id: 1, ...toDirectorDirective(parsed, model, intent === 'stage') }, model)
    assert.deepEqual(command.highlightFaces, parsed.directives.highlightFaces)
    assert.deepEqual(command.highlightCustomPlanes, parsed.directives.highlightCustomPlanes)

    const clearReq = { ...req, question: '关闭坐标系、隐藏法向量，并取消刚才的所有高亮和辅助线' }
    const cleared = validatePedagogyJson(buildFallbackReply(clearReq), clearReq)
    assert.equal(hasStageAction(cleared.directives), true)
    const clearCommand = toDirectorDirective(cleared, model, intent === 'stage')
    assert.deepEqual(clearCommand, {
      clearOverlays: true, highlightPoints: [], drawAuxLines: [], highlightFaces: [], highlightCustomPlanes: [],
      highlightPlanes: [], toggleAxes: false, toggleNormals: false, showCompletionBox: false, durationMs: 1200,
    })
    assert.equal(validatePedagogyJson({ ...local, directives: { ...local.directives, clearOverlays: null } }, req).directives.clearOverlays, undefined)
    assert.throws(() => validatePedagogyJson({ ...local, directives: { ...local.directives, clearOverlays: 'true' } }, req), /Invalid clearOverlays/)
  }
  const cube = request('cube-mnp', 0, 'stage')
  const clearOnly = validatePedagogyJson({ ...pedagogy(cube), directives: {
    cameraPreset: null, highlightPoints: [], drawAuxLines: [], setParamValue: null, toggleAxes: null, clearOverlays: true, highlightPlanes: [],
  } }, cube)
  assert.equal(hasStageAction({ ...clearOnly.directives, highlightPlanes: undefined }), true)
  assert.equal(toDirectorDirective(clearOnly, buildPresetScene('cube-mnp', 0), true).highlightPlanes, undefined)
  const top = cube.sceneState.surfaceFaces.find(face => face.every(name => name.endsWith('1'))).join('')
  for (const question of ['高亮 顶面', '高亮顶面 A₁ C₁ B₁ D₁']) {
    assert.deepEqual(buildFallbackReply({ ...cube, question }).directives.highlightFaces, [top])
  }
  assert.deepEqual(buildFallbackReply({ ...cube, question: '高亮平面 plane1' }).directives.highlightFaces, undefined)
})

test('local control combines lines, points, critical parameter positions, and completion in both inputs', () => {
  const cube = request('cube-mnp', 0, 'stage')
  const lines = buildFallbackReply({ ...cube, question: '连接AC和BD，高亮点M和点N' }).directives
  assert.deepEqual(lines.drawAuxLines, [['A', 'C'], ['B', 'D']])
  assert.deepEqual(lines.highlightPoints, ['M', 'N'])
  const section = buildFallbackReply({ ...cube, intent: 'question', question: '我想先看截面变成正六边形的样子，请帮我调过去并标出M、N、P三个点' }).directives
  assert.deepEqual(section.highlightPoints, ['M', 'N', 'P'])
  assert.equal(section.setParamValue, .25)
  assert.notEqual(buildFallbackReply({ ...cube, intent: 'question', question: '我算出 t=0.25，对吗？' }).actionLabel, '课堂控图')
  const sphere = { ...request('corner-sphere', 2, 'question'), question: '帮我补全长方体并画出外接球直径，转到正视角观察' }
  const completion = validatePedagogyJson(buildFallbackReply(sphere), sphere).directives
  assert.deepEqual(completion.highlightPoints, ['T'])
  assert.deepEqual(completion.drawAuxLines, [['P', 'T']])
  assert.equal(completion.cameraPreset, 'front')
})

test('guide repairs invalid JSON or references once even after dropping response format', async t => {
  for (const invalidSyntax of [true, false]) await t.test(invalidSyntax ? 'JSON syntax' : 'plane references', async t => {
    const req = { ...request(), question: '高亮平面 A1BD' }
    const valid = pedagogy(req)
    valid.directives.highlightCustomPlanes = [['A1', 'B', 'D']]
    const calls = []
    const f = await fixture(t, (_req, res, body) => {
      calls.push(body)
      if (calls.length === 1) return json(res, 422, { error: 'response_format unsupported' })
      if (calls.length === 2) {
        const invalid = structuredClone(valid)
        invalid.directives.highlightCustomPlanes = [['A1', 'B', 'UNKNOWN']]
        return json(res, 200, envelope(invalidSyntax ? '{"directives":' : JSON.stringify(invalid)))
      }
      const repair = JSON.parse(body.messages.at(-1).content)
      assert.match(repair.validationError, invalidSyntax ? /JSON/ : /unknown point/)
      assert.match(repair.instruction, /原请求与场景快照/)
      json(res, 200, envelope(JSON.stringify(valid)))
    })
    const result = await f.service.guide(req)
    assert.equal(result.mode, 'live')
    assert.deepEqual(result.directives.highlightCustomPlanes, [['A1', 'B', 'D']])
    assert.deepEqual(calls.map(body => [body.max_tokens, Boolean(body.response_format)]), [[4096, true], [4096, false], [4096, false]])
    assert.match(calls[0].messages[0].content, /必须填写相应的 directives/)
    assert.match(calls[0].messages[0].content, /highlightCustomPlanes/)
    const audit = await readFile(f.config.auditFile, 'utf8')
    assert.deepEqual(parseAuditLog(audit).map(entry => entry.outcome), ['retry-without-response-format', 'retry-validation-repair', 'success'])
    assert.doesNotMatch(audit, /UNKNOWN|高亮平面 A1BD|"validationError":/)
  })
})

test('guide and compiler share one abortable 600 ms retry for gateway errors', async t => {
  const req = request()
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  for (const [status, run, answer] of [
    [502, service => service.guide(req), pedagogy(req)],
    [504, service => service.parseProblem(TRAPEZOID_EXAMPLE), { supported: true, sceneDsl }],
  ]) await t.test(String(status), async t => {
    const calls = []
    const f = await fixture(t, (_req, res, body) => {
      calls.push({ time: performance.now(), body })
      if (calls.length === 1) json(res, status, {})
      else json(res, 200, envelope(JSON.stringify(answer)))
    })
    assert.equal((await run(f.service)).mode, 'live')
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[0].body, calls[1].body)
    assert.ok(calls[1].time - calls[0].time >= 580)
    assert.deepEqual((await readAudit(f.config.auditFile)).map(entry => entry.outcome), ['retry-transient-upstream', 'success'])
  })
  const controller = new AbortController()
  let calls = 0
  const f = await fixture(t, (_req, res) => {
    calls++
    json(res, 503, {})
    const abort = setTimeout(() => controller.abort(), 120)
    abort.unref()
  })
  const result = await f.service.guide(req, controller.signal)
  assert.equal(result.reason, 'timeout')
  assert.equal(calls, 1)
  assert.deepEqual((await readAudit(f.config.auditFile)).map(entry => entry.outcome), ['retry-transient-upstream'])
})

test('generic model errors and failed retries do not loop or expose provider messages', async t => {
  for (const [status, message, expected] of [[400, 'Unknown model', 1], [422, 'response_format extra inputs are not permitted', 2], [503, 'response_format unsupported', 2]]) await t.test(`${status}-${expected}`, async t => {
    let count = 0
    const f = await fixture(t, (_req, res) => { count++; json(res, status, { error: message }) })
    const response = await f.service.guide(request())
    assert.equal(response.mode, 'fallback'); assert.equal(count, expected); assert.equal(response.reason, 'upstream-error')
    assert.equal(response.pedagogyReply.includes('Unknown model'), false)
  })
})
test('malformed JSON and unsafe model directives fall back without reaching renderer', async t => {
  for (const content of ['not JSON', JSON.stringify({ ...pedagogy(request()), directives: { ...pedagogy(request()).directives, highlightPoints: ['invented'] } })]) await t.test(content.slice(0, 15), async t => {
    const f = await fixture(t, (_req, res) => json(res, 200, envelope(content)))
    const result = await f.service.guide(request())
    assert.equal(result.mode, 'fallback'); assert.equal(result.reason, 'invalid-model-response')
    const health = await f.service.health(); assert.equal(health.mode, 'fallback'); assert.equal(health.fallbackReason, 'invalid-model-response')
    assert.deepEqual((await readAudit(f.config.auditFile)).map(entry => entry.outcome), ['retry-validation-repair', 'invalid-model-response'])
  })
})
test('one total timeout covers retries and returns a valid local guide', async t => {
  let calls = 0
  const f = await fixture(t, (_req, res) => {
    calls++
    if (calls === 1) json(res, 400, { error: 'response_format unsupported' })
    else { const timer = setTimeout(() => { if (!res.destroyed) json(res, 200, {}) }, 500); timer.unref() }
  }, {}, { timeoutMs: 80 })
  const started = Date.now(), result = await f.service.guide(request())
  assert.equal(result.mode, 'fallback'); assert.equal(result.reason, 'timeout'); assert.equal(calls, 2)
  assert.ok(Date.now() - started < 450)
})
test('missing key and offline transport degrade safely; health cannot claim connectivity from key alone', async t => {
  let count = 0
  const f = await fixture(t, (_req, res) => { count++; json(res, 503, {}) }, { apiKey: '' })
  assert.equal((await f.service.guide(request())).reason, 'missing-key')
  const noKey = await f.service.health(); assert.equal(noKey.hasKey, false); assert.equal(noKey.mode, 'fallback'); assert.equal(count, 0)
  const offline = new GuideService({ ...f.config, apiKey: 'test-only', baseUrl: 'http://127.0.0.1:1/v1' })
  assert.equal((await offline.guide(request())).mode, 'fallback'); assert.equal((await offline.health()).mode, 'fallback')
  const invalidUrl = new GuideService({ ...f.config, apiKey: 'test-only', baseUrl: 'https://user:private@invalid.example/v1' })
  assert.equal((await invalidUrl.guide(request())).reason, 'invalid-config'); assert.equal((await invalidUrl.health()).baseUrlHost, 'unconfigured')
})
test('model inventory alone cannot claim successful generation; initial health stays unverified', async t => {
  const f = await fixture(t, (req, res) => {
    assert.equal(req.url, '/v1/models'); assert.equal(req.headers.authorization, 'Bearer test-only-credential')
    json(res, 200, { data: [{ id: 'test-model' }] })
  })
  const health = await f.service.health(); assert.equal(health.mode, 'unverified'); assert.equal(health.lastSuccessAt, null); assert.equal(health.baseUrlHost, new URL(f.config.baseUrl).host)
  assert.equal('apiKey' in health, false)
})
test('concurrent real calls keep an intact metadata-only audit array', async t => {
  const req = request(), f = await fixture(t, (_req, res) => json(res, 200, envelope(JSON.stringify(pedagogy(req)))))
  const replies = await Promise.all(Array.from({ length: 6 }, () => f.service.guide(req)))
  assert.ok(replies.every(reply => reply.mode === 'live' && reply.auditRecorded))
  const audit = await readAudit(f.config.auditFile)
  assert.equal(audit.length, 6); assert.equal(new Set(audit.map(entry => entry.requestId)).size, 6)
  for (const entry of audit) { assert.equal(entry.toolName, 'socratic-guide.chat.completions'); assert.equal(entry.model, f.config.model); assert.ok(entry.timestamp); assert.equal(entry.promptSummary.questionCharacters, req.question.length) }
})
test('Express routes validate requests, deliver offline guides, and host production SPA without exposing dotfiles', async t => {
  const f = await fixture(t, undefined, { apiKey: '', production: true })
  await mkdir(f.config.distDir); await writeFile(join(f.config.distDir, 'index.html'), '<html>liji-test</html>')
  const base = await serve(t, createApp(f.config, f.service))
  const health = await (await fetch(`${base}/api/health`)).json()
  assert.deepEqual(Object.keys(health).sort(), ['mode', 'status'])
  assert.equal(health.status, 'ok'); assert.equal(health.mode, 'fallback')
  const response = await fetch(`${base}/api/socratic-guide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request()) })
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store'); assert.equal((await response.json()).mode, 'fallback')
  const invalid = await fetch(`${base}/api/socratic-guide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"question":"missing state"}' })
  assert.equal(invalid.status, 400)
  const malformed = await fetch(`${base}/api/socratic-guide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{broken' }); assert.equal(malformed.status, 400)
  for (const path of ['/api/unknown', '/.env', '/server/aigc_audit_log.json', '/assets/missing.js']) assert.equal((await fetch(`${base}${path}`)).status, 404)
  assert.ok((await (await fetch(`${base}/lesson/one`)).text()).includes('liji-test'))
  const origin = await fetch(`${base}/api/health`, { headers: { Origin: 'https://untrusted.example' } }); assert.equal(origin.headers.has('access-control-allow-origin'), false)
  const compiled = await fetch(`${base}/api/parse-problem`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ statement: RECONSTRUCTION_EXAMPLES[0].text }) })
  const scene = await compiled.json(); assert.equal(scene.ok, true); assert.equal(scene.mode, 'fallback'); assert.equal(scene.sceneDsl.geometry.width, 3)
  const unknown = await fetch(`${base}/api/parse-problem`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ statement: '圆锥体的截面' }) }); assert.equal((await unknown.json()).ok, false)
  const bad = await fetch(`${base}/api/parse-problem`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); assert.equal(bad.status, 400)
})
test('problem compiler shares format retry, JSON cleanup, metadata-only audit and guide compatibility', async t => {
  const statement = RECONSTRUCTION_EXAMPLES[0].text, dsl = compileLocalProblem(statement).sceneDsl
  let calls = 0
  const f = await fixture(t, (_req, res, body) => {
    calls++; assert.ok(body.messages[0].content.includes('SceneDSL'))
    assert.deepEqual(JSON.parse(body.messages[1].content), { statement })
    if (calls === 1) json(res, 422, { error: 'response_format json_object unsupported' })
    else json(res, 200, envelope(`<think>ignored</think>\n\`\`\`json\n${JSON.stringify({ supported: true, sceneDsl: dsl })}\n\`\`\``))
  })
  const reply = await f.service.parseProblem(statement)
  assert.equal(reply.mode, 'live'); assert.equal(reply.ok, true); assert.equal(reply.auditRecorded, true); assert.equal(calls, 2)
  const audit = await readAudit(f.config.auditFile)
  assert.equal(audit.length, 2); assert.ok(audit.every(x => x.toolName === 'parse-problem.chat.completions'))
  assert.ok(!JSON.stringify(audit).includes(statement)); assert.ok(!JSON.stringify(audit).includes(f.config.apiKey))
})
test('invalid model geometry falls back to faithful local compilation; unknown family is not fabricated', async t => {
  const statement = RECONSTRUCTION_EXAMPLES[2].text
  const f = await fixture(t, (_req, res) => json(res, 200, envelope('{"supported":true,"sceneDsl":{"version":99}}')))
  const result = await f.service.parseProblem(statement)
  assert.equal(result.ok, true); assert.equal(result.mode, 'fallback'); assert.equal(result.sceneDsl.geometry.b, 3)
  const unknown = await f.service.parseProblem('任意十二面体外接球')
  assert.equal(unknown.ok, false); assert.ok(unknown.message.includes('支持'))
})
test('official DeepSeek uses non-thinking JSON mode without leaking vendor parameters to other gateways', async t => {
  const req = request(); let sent
  const fetcher = async (_url, init) => { sent = JSON.parse(init.body); return new Response(JSON.stringify(envelope(JSON.stringify(pedagogy(req)))), { status: 200, headers: { 'Content-Type': 'application/json' } }) }
  const official = await fixture(t, undefined, { baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' }, { fetch: fetcher })
  assert.equal((await official.service.guide(req)).mode, 'live')
  assert.deepEqual(sent.thinking, { type: 'disabled' }); assert.deepEqual(sent.response_format, { type: 'json_object' })
  const other = await fixture(t, undefined, {}, { fetch: fetcher })
  assert.equal((await other.service.guide(req)).mode, 'live'); assert.equal('thinking' in sent, false)
})
test('official compiler selects its model and thinking budget while guide and vision keep their own route', async t => {
  const req = request(), statement = TRAPEZOID_EXAMPLE
  const sceneDsl = compileLocalProblem(statement).sceneDsl
  const calls = [], durations = []
  const timeout = AbortSignal.timeout
  t.mock.method(AbortSignal, 'timeout', ms => { durations.push(ms); return timeout(ms) })
  const fetcher = async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    const value = Array.isArray(body.messages[1].content) ? { supported: true, statement, diagramNotes: '', warnings: [] }
      : JSON.parse(body.messages[1].content).question ? pedagogy(req) : { supported: true, sceneDsl }
    return Response.json({ choices: [{ message: { reasoning_content: 'private chain of thought', content: JSON.stringify(value) } }] })
  }
  const config = { baseUrl: 'https://api.deepseek.com', compileModel: 'compile-model', visionModel: 'vision-model', compileReasoningEffort: 'high' }
  const official = await fixture(t, undefined, config, { fetch: fetcher })
  const compiled = await official.service.parseProblem(statement)
  assert.equal(compiled.model, 'compile-model'); assert.equal(compiled.mode, 'live')
  const health = await official.service.health()
  assert.equal(health.mode, 'live'); assert.equal(health.model, 'compile-model')
  assert.equal((await official.service.guide(req)).model, 'test-model')
  assert.equal((await official.service.extractProblem({ imageDataUrl: pngDataUrl })).supported, true)
  assert.deepEqual(calls.map(body => [body.model, body.thinking?.type, body.max_tokens]), [
    ['compile-model', 'enabled', 24576], ['test-model', 'disabled', 4096], ['vision-model', 'disabled', 2048],
  ])
  assert.deepEqual(durations, [180_000, 45_000, 45_000])
  assert.ok(calls.every(body => !('reasoning_effort' in body) && body.response_format.type === 'json_object'))
  const audit = await readFile(official.config.auditFile, 'utf8')
  assert.match(audit, /compile-model/); assert.doesNotMatch(audit, /private chain of thought/)
  for (const compileThinking of ['disabled', 'auto']) {
    const other = await fixture(t, undefined, { baseUrl: config.baseUrl, compileThinking }, { fetch: fetcher })
    assert.equal((await other.service.parseProblem(statement)).mode, 'live')
    const body = calls.at(-1)
    assert.equal(body.model, 'test-model'); assert.equal(body.max_tokens, 4096)
    assert.deepEqual(body.thinking, { type: 'disabled' })
    assert.equal(durations.at(-1), 55000)
  }
})
test('compiler drops rejected reasoning parameters once and keeps JSON format and the audit trail', async t => {
  const statement = TRAPEZOID_EXAMPLE, sceneDsl = compileLocalProblem(statement).sceneDsl
  for (const [status, field, succeeds] of [[400, 'reasoning_effort', true], [422, 'thinking', false]]) await t.test(`${status} ${field}`, async t => {
    const calls = []
    const f = await fixture(t, (_req, res, body) => {
      calls.push(body)
      if (calls.length === 1 || !succeeds) json(res, status, { error: { message: `${field} is unsupported` } })
      else json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl })))
    }, { compileModel: 'gateway-reasoner', compileThinking: 'disabled', compileReasoningEffort: 'xhigh' })
    const result = await f.service.parseProblem(statement)
    assert.equal(result.mode, succeeds ? 'live' : 'fallback')
    assert.deepEqual(calls.map(body => [body.model, body.reasoning_effort, body.response_format.type, body.max_tokens]), [
      ['gateway-reasoner', 'xhigh', 'json_object', 24576], ['gateway-reasoner', undefined, 'json_object', 24576],
    ])
    assert.ok(calls.every(body => !('thinking' in body)))
    const audits = await readAudit(f.config.auditFile)
    assert.deepEqual(audits.map(e => e.outcome), ['retry-without-reasoning-parameters', succeeds ? 'success' : 'upstream-error'])
  })
})
test('custom-polyhedron compilation and plane/normal directing pass through the same live API contract', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const scene = buildSceneDSL(sceneDsl, 0), guideRequest = request()
  guideRequest.sceneState = createSceneFacts(scene, false, 1); guideRequest.intent = 'vector'
  let calls = 0
  const f = await fixture(t, (_req, res) => {
    calls++
    json(res, 200, envelope(JSON.stringify(calls === 1 ? { supported: true, sceneDsl } : pedagogy(guideRequest))))
  })
  const compiled = await f.service.parseProblem(TRAPEZOID_EXAMPLE)
  assert.equal(compiled.ok, true); assert.equal(compiled.mode, 'live'); assert.equal(compiled.sceneDsl.geometry.type, 'custom_polyhedron')
  const reply = await f.service.guide(normalizeGuideRequest(guideRequest))
  assert.equal(reply.mode, 'live'); assert.equal(reply.directives.setParamValue, null)
  assert.deepEqual(reply.directives.highlightPlanes, ['plane1', 'plane2']); assert.equal(reply.directives.toggleNormals, true)
})

test('a freeform tetrahedron can compile without a local recipe and its dependent midpoint follows the parameter', async t => {
  const statement = '三棱锥 P-ABC，AB=2，AC=2，AP=3。Q 沿棱 AP 运动，N 为 BQ 的中点。观察直线 CN 与平面 ABC 所成的角。'
  assert.equal(compileLocalProblem(statement).ok, false)
  const sceneDsl = {
    version: 1, title: '四面体中点轨迹', statement: '见输入题干',
    geometry: {
      type: 'custom_polyhedron', originVertex: 'A', representative: true, assumptions: ['取 AB、AC、AP 两两垂直的构型。'],
      vertices: { A: [0, 0, 0], B: [2, 0, 0], C: [0, 2, 0], P: [0, 0, 3] },
      faces: [['A', 'B', 'C'], ['A', 'B', 'P'], ['A', 'C', 'P'], ['B', 'C', 'P']],
      highlightTargets: { taskType: 'line_plane_angle', line: ['C', 'N'], plane1: { label: '面ABC', points: ['A', 'B', 'C'] } },
    },
    mode: { kind: 'custom_polyhedron' }, parameter: { min: 0, max: 1, initial: .5 },
    movingPoint: { name: 'Q', kind: 'lerp', from: 'A', to: 'P' },
    fixedPoints: [{ name: 'N', kind: 'lerp', from: 'B', to: 'Q', t: .5 }],
    exploration: [
      { title: '识图', question: '点 N 依赖哪些点？' },
      { title: '观察', question: '试比较 N 的两个位置。', directive: { drawAuxLines: [['B', 'Q']], setParamValue: 1 } },
      { title: '验证', question: 'CN 的竖直分量如何变化？' },
    ],
  }
  const f = await fixture(t, (_req, res, body) => {
    assert.deepEqual(JSON.parse(body.messages[1].content), { statement })
    const alternate = structuredClone(sceneDsl)
    const { taskType, line, plane1 } = alternate.geometry.highlightTargets
    alternate.geometry.highlightTargets = ['CN', 'ABC']
    alternate.mode = { kind: taskType, line, plane1: { points: plane1.points } }
    json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl: alternate })))
  })
  const result = await f.service.parseProblem(statement)
  assert.equal(result.mode, 'live')
  assert.equal(result.ok, true, result.message)
  const compiled = result.sceneDsl
  const start = buildSceneDSL(compiled, 0), end = buildSceneDSL(compiled, 1)
  assert.equal(start.polyhedron.edges.length, 6)
  assert.deepEqual(start.points.N, { x: 1, y: 0, z: 0 })
  assert.deepEqual(end.points.N, { x: 1, y: 0, z: 1.5 })
  assert.equal(start.custom.linePlaneSine, 0)
  assert.ok(end.custom.linePlaneSine > .5)
  const snapshot = normalizeGuideRequest({ ...request(), sceneState: createSceneFacts(end, false, 1) })
  assert.deepEqual(snapshot.sceneState.points.N, end.points.N)
})

test('same-origin public host CORS succeeds, third-party origins stay blocked, and AI endpoints enforce per-IP rate limits', async t => {
  const f = await fixture(t, (_req, res) => json(res, 200, envelope(JSON.stringify(pedagogy(request())))), { rateLimitPerMinute: 2 })
  const url = await serve(t, createApp(f.config, f.service))
  const host = new URL(url).host
  const sameOrigin = await fetch(`${url}/api/health`, { headers: { Origin: `http://${host}` } })
  assert.equal(sameOrigin.headers.get('access-control-allow-origin'), `http://${host}`)
  const foreign = await fetch(`${url}/api/health`, { headers: { Origin: 'https://evil.example' } })
  assert.equal(foreign.headers.get('access-control-allow-origin'), null)
  const payload = JSON.stringify(request())
  const post = () => fetch(`${url}/api/socratic-guide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload })
  assert.equal((await post()).status, 200)
  assert.equal((await post()).status, 200)
  const limited = await post()
  assert.equal(limited.status, 429)
  assert.equal((await limited.json()).error, 'rate-limited')
  const healthReply = await fetch(`${url}/api/health`)
  assert.equal(healthReply.status, 200)
  assert.deepEqual(Object.keys(await healthReply.json()).sort(), ['mode', 'status'])
})

test('production rate limiter ignores forged X-Forwarded-For headers when trustProxy is disabled', async t => {
  const f = await fixture(t, (_req, res) => json(res, 200, envelope(JSON.stringify(pedagogy(request())))), { production: true, rateLimitPerMinute: 2 })
  await mkdir(f.config.distDir); await writeFile(join(f.config.distDir, 'index.html'), '<html>liji-test</html>')
  const url = await serve(t, createApp(f.config, f.service))
  const payload = JSON.stringify(request())
  const postWithXff = xff => fetch(`${url}/api/socratic-guide`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff },
    body: payload,
  })
  assert.equal((await postWithXff('1.2.3.1')).status, 200)
  assert.equal((await postWithXff('1.2.3.2')).status, 200)
  const limited = await postWithXff('1.2.3.3')
  assert.equal(limited.status, 429)
  assert.equal((await limited.json()).error, 'rate-limited')
})


test('compiler treats mid-stream body read termination as transient transport retry without polluting repair messages', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const calls = []
  const fetcher = async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    if (calls.length === 1) {
      return { ok: true, status: 200, text: async () => { throw new TypeError('terminated') } }
    }
    return new Response(JSON.stringify(envelope(JSON.stringify({ supported: true, sceneDsl }))), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  const f = await fixture(t, undefined, {}, { fetch: fetcher })
  const reply = await f.service.parseProblem(TRAPEZOID_EXAMPLE)
  assert.equal(reply.ok, true)
  assert.equal(reply.mode, 'live')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].messages.length, 2)
  assert.equal(JSON.stringify(calls[1]).includes('terminated'), false)
  const audit = await readAudit(f.config.auditFile)
  assert.deepEqual(audit.map(entry => [entry.attempt, entry.outcome, entry.status]), [[1, 'retry-transient-upstream', null], [2, 'success', 200]])
})

test('Scheme A pre-normalizer runs in fast non-thinking mode, preserves raw statement, and fails open on upstream error', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const raw = String.raw`底面为直角梯形的四棱锥 $P-ABCD$，$AB\parallel CD$，$AD\perp AB$，$AB=4$，$CD=2$，$AD=2$，$PA\perp$平面 $ABCD$，$PA=3$。求二面角 $B-PC-D$ 的余弦值。`
  const calls = []
  const fetcher = async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    if (calls.length === 1) {
      return new Response(JSON.stringify(envelope(JSON.stringify({
        normalizedStatement: TRAPEZOID_EXAMPLE,
        subQuestions: ['(1) 求二面角B-PC-D的余弦值。'],
        explicitFacts: ['AB=4', 'CD=2', 'AD=2', 'PA=3', 'PA⊥平面ABCD'],
        recommendedFocus: { subQuestionIndex: 0, taskHint: '求二面角B-PC-D的余弦值' },
      }))), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify(envelope(JSON.stringify({ supported: true, sceneDsl }))), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  const f = await fixture(t, undefined, { baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', compileThinking: 'enabled', preNormalize: true }, { fetch: fetcher })
  const reply = await f.service.parseProblem(raw)
  assert.equal(reply.ok, true)
  assert.equal(reply.mode, 'live')
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].thinking, { type: 'disabled' })
  assert.equal(calls[0].temperature, 0)
  assert.deepEqual(calls[1].thinking, { type: 'enabled' })
  const compilerPayload = JSON.parse(calls[1].messages[1].content)
  assert.equal(compilerPayload.normalizedProblem.normalizedStatement, TRAPEZOID_EXAMPLE)
  assert.equal(reply.sceneDsl.statement, '底面为直角梯形的四棱锥 P-ABCD，AB∥ CD，AD⊥ AB，AB=4，CD=2，AD=2，PA⊥平面 ABCD，PA=3。求二面角 B-PC-D 的余弦值。')

  // Fail-open when normalizer returns 500
  let failOpenCalls = 0
  const failOpen = await fixture(t, undefined, { preNormalize: true }, {
    fetch: async () => {
      failOpenCalls++
      if (failOpenCalls === 1) return new Response('err', { status: 500 })
      return new Response(JSON.stringify(envelope(JSON.stringify({ supported: true, sceneDsl }))), { status: 200, headers: { 'Content-Type': 'application/json' } })
    },
  })
  const fallbackNorm = await failOpen.service.parseProblem(TRAPEZOID_EXAMPLE)
  assert.equal(fallbackNorm.ok, true)
  assert.equal(fallbackNorm.mode, 'live')
  assert.equal(failOpenCalls, 2)
})


test('pre-normalizer reattaches subQuestions if model puts only shared stem in normalizedStatement', async () => {
  const { validateNormalizedProblem } = await import('../server/normalizerPrompt.ts')
  const hint = validateNormalizedProblem({
    normalizedStatement: '已知四边形ABCD和CDEF都是直角梯形，二面角F-DC-B为60°。',
    subQuestions: ['(1) 证明 FN⊥AD。', '(2) 求直线 BM 与平面 ADE 所成角的正弦。'],
  })
  assert.match(hint.normalizedStatement, /证明 FN⊥AD/)
  assert.match(hint.normalizedStatement, /求直线 BM 与平面 ADE 所成角的正弦/)
})

test('public AI replies strip gateway model prefixes while keeping raw model in audit log', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const surfaceDsl = compileLocalSurfaceProblem(coneStatement).surfaceDsl
  const req = request()
  const sReq = surfaceGuideRequest()
  const f = await fixture(t, (_req, res, body) => {
    const text = JSON.stringify(body ?? '')
    if (text.includes('surfaceDsl')) json(res, 200, envelope(JSON.stringify({ supported: true, surfaceDsl })))
    else if (text.includes('snapshot')) {
      json(res, 200, envelope(JSON.stringify({ pedagogyReply: '先看轴截面。', actionLabel: '切轴截面', directives: { sectionMode: 'axial' } })))
    } else if (text.includes('SceneDSL')) json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl })))
    else json(res, 200, envelope(JSON.stringify(pedagogy(req))))
  }, { model: 'cn:minimax-m3.1-flash', compileModel: 'cn:minimax-m3.1-flash' })
  const base = await serve(t, createApp(f.config, f.service))

  const pReply = await (await postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })).json()
  assert.equal(pReply.model, 'minimax-m3.1-flash')
  const sReply = await (await postJson(base, '/api/parse-surface', { statement: coneStatement })).json()
  assert.equal(sReply.model, 'minimax-m3.1-flash')
  const gReply = await (await postJson(base, '/api/socratic-guide', req)).json()
  assert.equal(gReply.model, 'minimax-m3.1-flash')
  const sgReply = await (await postJson(base, '/api/surface-guide', sReq)).json()
  assert.equal(sgReply.model, 'minimax-m3.1-flash')

  const audit = await readAudit(f.config.auditFile)
  assert.ok(audit.length >= 4)
  assert.ok(audit.every(entry => entry.model === 'cn:minimax-m3.1-flash'))
})

test('compile cache deduplicates polyhedron and surface compiles, supports bypassCache, and persists across restarts', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const surfaceDsl = compileLocalSurfaceProblem(coneStatement).surfaceDsl
  let upstreamCalls = 0
  const f = await fixture(t, (_req, res, body) => {
    upstreamCalls++
    const isSurface = JSON.stringify(body ?? '').includes('surfaceDsl')
    json(res, 200, envelope(JSON.stringify(isSurface ? { supported: true, surfaceDsl } : { supported: true, sceneDsl })))
  })
  const cacheFile = join(f.dir, 'compile-cache.json')
  const cfg = { ...f.config, compileCacheFile: cacheFile }
  const s1 = new GuideService(cfg)
  const b1 = await serve(t, createApp(cfg, s1))

  const first = await (await postJson(b1, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })).json()
  assert.equal(first.ok, true); assert.equal(first.cached, undefined); assert.equal(upstreamCalls, 1)

  const second = await (await postJson(b1, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })).json()
  assert.equal(second.ok, true); assert.equal(second.cached, true); assert.equal(upstreamCalls, 1)

  const bypassed = await (await postJson(b1, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE, bypassCache: true })).json()
  assert.equal(bypassed.ok, true); assert.equal(bypassed.cached, undefined); assert.equal(upstreamCalls, 2)

  const surf1 = await (await postJson(b1, '/api/parse-surface', { statement: coneStatement })).json()
  assert.equal(surf1.ok, true); assert.equal(surf1.cached, undefined); assert.equal(upstreamCalls, 3)
  const surf2 = await (await postJson(b1, '/api/parse-surface', { statement: coneStatement })).json()
  assert.equal(surf2.ok, true); assert.equal(surf2.cached, true); assert.equal(upstreamCalls, 3)

  // New GuideService instance loads persisted disk cache
  const s2 = new GuideService(cfg)
  const b2 = await serve(t, createApp(cfg, s2))
  const reloaded = await (await postJson(b2, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })).json()
  assert.equal(reloaded.ok, true); assert.equal(reloaded.cached, true); assert.equal(upstreamCalls, 3)

  // Failed/fallback results are never cached
  let failCalls = 0
  const fFail = await fixture(t, (_req, res) => { failCalls++; json(res, 500, {}) }, { compileCacheFile: join(f.dir, 'fail-cache.json') })
  const rFail1 = await fFail.service.parseProblem(TRAPEZOID_EXAMPLE)
  const rFail2 = await fFail.service.parseProblem(TRAPEZOID_EXAMPLE)
  assert.equal(rFail1.mode, 'fallback'); assert.equal(rFail2.cached, undefined); assert.equal(failCalls, 2)

  // Prompt hash invalidation produces a distinct cache key
  const { buildCompileCacheKey, hashPrompt } = await import('../server/compileCache.ts')
  const k1 = buildCompileCacheKey({ domain: 'polyhedron', normalizedStatement: TRAPEZOID_EXAMPLE, diagramNotes: '', primaryModel: 'm', fallbackModel: '', promptHash: hashPrompt('v1') })
  const k2 = buildCompileCacheKey({ domain: 'polyhedron', normalizedStatement: TRAPEZOID_EXAMPLE, diagramNotes: '', primaryModel: 'm', fallbackModel: '', promptHash: hashPrompt('v2') })
  assert.notEqual(k1, k2)
})

test('concurrency gate caps parallel compiles with 503 and allows cache hits while busy', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const release = Promise.withResolvers()
  const f = await fixture(t, async (_req, res) => {
    await release.promise
    json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl })))
  }, { maxConcurrentCompiles: 1, heavyRateLimitPerMinute: 0 })
  const base = await serve(t, createApp(f.config, f.service))

  const p1 = postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })
  await new Promise(r => setTimeout(r, 25))
  const busyRes = await postJson(base, '/api/parse-problem', { statement: '另一个四棱锥 P-ABCD，PA=1，求体积。' })
  assert.equal(busyRes.status, 503)
  assert.equal((await busyRes.json()).error, 'concurrency-limited')

  release.resolve()
  assert.equal((await p1).status, 200)
  // Slot released + cache hit succeeds even if gate were tight
  const cachedRes = await postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })
  assert.equal(cachedRes.status, 200)
  assert.equal((await cachedRes.json()).cached, true)
})

test('daily budget caps upstream calls with 429 while cache hits remain free', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  let calls = 0
  const f = await fixture(t, (_req, res) => {
    calls++
    json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl })))
  }, { dailyBudget: 1, heavyRateLimitPerMinute: 0 })
  const base = await serve(t, createApp(f.config, f.service))

  const r1 = await postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })
  assert.equal(r1.status, 200)
  assert.equal(calls, 1)

  const cached = await postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })
  assert.equal(cached.status, 200)
  assert.equal((await cached.json()).cached, true)
  assert.equal(calls, 1)

  const over = await postJson(base, '/api/parse-problem', { statement: '四棱锥 P-ABCD，底面矩形 AB=2, BC=3, PA=4，求体积。' })
  assert.equal(over.status, 429)
  assert.equal((await over.json()).error, 'daily-budget-exceeded')
})

test('heavy and light rate limiters use independent buckets and security headers are present', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const f = await fixture(t, (_req, res, body) => {
    const isCompile = JSON.stringify(body ?? '').includes('SceneDSL')
    json(res, 200, envelope(JSON.stringify(isCompile ? { supported: true, sceneDsl } : pedagogy(request()))))
  }, { heavyRateLimitPerMinute: 1, rateLimitPerMinute: 3 })
  const base = await serve(t, createApp(f.config, f.service))

  const h = await fetch(`${base}/api/health`)
  assert.equal(h.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(h.headers.get('x-frame-options'), 'DENY')
  assert.equal(h.headers.get('referrer-policy'), 'no-referrer')
  assert.deepEqual(Object.keys(await h.json()).sort(), ['mode', 'status'])

  assert.equal((await postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })).status, 200)
  assert.equal((await postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })).status, 429)
  // Light endpoint bucket is unaffected
  assert.equal((await postJson(base, '/api/socratic-guide', request())).status, 200)
  assert.equal((await postJson(base, '/api/socratic-guide', request())).status, 200)
})

test('optional accessCode gates AI endpoints behind /api/auth HttpOnly cookie without altering unauthenticated /api/health when disabled', async t => {
  const f = await fixture(t, (_req, res) => json(res, 200, envelope(JSON.stringify(pedagogy(request())))), { accessCode: 'ccnu-2026' })
  const base = await serve(t, createApp(f.config, f.service))

  const h0 = await (await fetch(`${base}/api/health`)).json()
  assert.equal(h0.authRequired, true); assert.equal(h0.authenticated, false)

  const blocked = await postJson(base, '/api/socratic-guide', request())
  assert.equal(blocked.status, 401)
  assert.equal((await blocked.json()).error, 'auth-required')

  const badAuth = await postJson(base, '/api/auth', { code: 'wrong' })
  assert.equal(badAuth.status, 401)

  const goodAuth = await postJson(base, '/api/auth', { code: 'ccnu-2026' })
  assert.equal(goodAuth.status, 200)
  const setCookie = goodAuth.headers.get('set-cookie')
  assert.ok(setCookie && setCookie.includes('HttpOnly') && setCookie.includes('liji_access='))
  const cookie = setCookie.split(';', 1)[0]

  const h1 = await (await fetch(`${base}/api/health`, { headers: { Cookie: cookie } })).json()
  assert.equal(h1.authRequired, true); assert.equal(h1.authenticated, true)

  const allowed = await fetch(`${base}/api/socratic-guide`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(request()),
  })
  assert.equal(allowed.status, 200)
})

test('JSONL audit records durationMs, cacheHit, escalated, representative, validationErrorKind and parses legacy JSON arrays', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  let call = 0
  const f = await fixture(t, (_req, res, body) => {
    call++
    if (body.model === 'primary-c') {
      json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl: { ...sceneDsl, version: 99 } })))
      return
    }
    json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl })))
  }, { compileModel: 'primary-c', compileFallbackModel: 'fallback-c' })
  const base = await serve(t, createApp(f.config, f.service))

  const r1 = await (await postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })).json()
  assert.equal(r1.ok, true)
  const r2 = await (await postJson(base, '/api/parse-problem', { statement: TRAPEZOID_EXAMPLE })).json()
  assert.equal(r2.ok, true)
  assert.equal(r2.cached, true)

  const raw = await readFile(f.config.auditFile, 'utf8')
  const lines = raw.trim().split('\n')
  assert.equal(lines.length, 4)
  const entries = lines.map(line => JSON.parse(line))
  assert.equal(entries[0].outcome, 'retry-validation-repair')
  assert.equal(entries[0].validationErrorKind, 'schema-or-other')
  assert.ok(typeof entries[0].durationMs === 'number' && entries[0].durationMs >= 0)
  assert.equal(entries[2].outcome, 'success')
  assert.equal(entries[2].escalated, true)
  assert.equal(entries[2].representative, false)
  assert.equal(entries[3].outcome, 'cache-hit')
  assert.equal(entries[3].cacheHit, true)
  assert.equal(entries[3].durationMs, 0)
  assert.equal(entries[3].representative, false)

  assert.deepEqual(parseAuditLog(JSON.stringify(entries)), entries)

  const summary = await execFileAsync(process.execPath, ['scripts/audit-summary.mjs', f.config.auditFile], { cwd: process.cwd() })
  assert.match(summary.stdout, /parse-problem\.chat\.completions/)
  assert.match(summary.stdout, /P50 耗时/)
  assert.match(summary.stdout, /P90 耗时/)
  assert.match(summary.stdout, /schema-or-other/)
  assert.ok(call >= 3)
})

test('parse-problem streams NDJSON progress stages, heartbeats and result while keeping HTTP 429/503 status', async t => {
  const sceneDsl = compileLocalProblem(TRAPEZOID_EXAMPLE).sceneDsl
  const release = Promise.withResolvers()
  const f = await fixture(t, async (_req, res, body) => {
    const prompt = JSON.stringify(body ?? '')
    if (prompt.includes('scene-dsl-normalizer') || prompt.includes('原始题干')) {
      json(res, 200, envelope(JSON.stringify({ normalizedStatement: TRAPEZOID_EXAMPLE })))
      return
    }
    if (body.model === 'primary-c') {
      await new Promise(resolve => setTimeout(resolve, 40))
      json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl: { ...sceneDsl, geometry: { ...sceneDsl.geometry, vertices: { ...sceneDsl.geometry.vertices, P: [0, 0, 9] } } } })))
      return
    }
    await release.promise
    json(res, 200, envelope(JSON.stringify({ supported: true, sceneDsl })))
  }, { compileModel: 'primary-c', compileFallbackModel: 'fallback-c', preNormalize: true, maxConcurrentCompiles: 1, dailyBudget: 5 })
  const base = await serve(t, createApp(f.config, f.service, { heartbeatMs: 25 }))

  const streamReq = fetch(`${base}/api/parse-problem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson, application/json' },
    body: JSON.stringify({ statement: TRAPEZOID_EXAMPLE }),
  })
  await new Promise(resolve => setTimeout(resolve, 70))
  // While streamReq is active, a second request hits concurrency gate and still gets HTTP 503 JSON even with Accept: application/x-ndjson
  const busyRes = await fetch(`${base}/api/parse-problem`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
    body: JSON.stringify({ statement: '四棱锥 P-ABCD，AB=2，BC=3，PA=4，求体积。' }),
  })
  assert.equal(busyRes.status, 503)
  assert.equal((await busyRes.json()).error, 'concurrency-limited')

  release.resolve()
  const response = await streamReq
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /application\/x-ndjson/)
  const events = (await response.text()).trim().split('\n').map(line => JSON.parse(line))
  const stages = events.filter(e => e.type === 'stage').map(e => e.stage)
  assert.deepEqual(stages, ['normalizing', 'compiling_primary', 'repairing', 'escalating_fallback'])
  assert.ok(events.some(e => e.type === 'heartbeat'))
  const finalEvent = events.at(-1)
  assert.equal(finalEvent.type, 'result')
  assert.equal(finalEvent.data.ok, true)
  assert.equal(finalEvent.data.mode, 'live')
  assert.ok(finalEvent.data.sceneDsl.geometry.verifiedFacts.includes('PA = 3'))

  // Client helper requestProblem also consumes NDJSON transparently and reports stages
  const seenStages = []
  const helperReply = await (async () => {
    const prevFetch = globalThis.fetch
    globalThis.fetch = (input, init) => prevFetch(typeof input === 'string' && input.startsWith('/') ? `${base}${input}` : input, init)
    try {
      return await requestProblem(TRAPEZOID_EXAMPLE, new AbortController().signal, undefined, {
        bypassCache: true,
        onProgress: event => { if (event.stage) seenStages.push(event.stage) },
      })
    } finally {
      globalThis.fetch = prevFetch
    }
  })()
  assert.equal(helperReply.ok, true)
  assert.deepEqual(seenStages, ['normalizing', 'compiling_primary', 'repairing', 'escalating_fallback'])
})

test('parseProblem scopes independent-geometry multi-part compile requests to Part (1) while preserving full multi-part plan, and compiles single-question rebuilds untouched', async t => {
  const twoPartStatement = [
    '在四棱锥 P-ABCD 中，底面 ABCD 为直角梯形，AB=√3，CD=1，PA=2，PA⊥平面 ABCD。',
    '(1) 当 AD⊥PB 时，证明直线 AD 平行于平面 PBC。',
    '(2) 当 AD⊥DC 且二面角 A-CP-D 的正弦值为 √42/7 时，求棱 AD 的长度。',
  ].join('\n')
  const part1SceneDsl = {
    version: 1,
    title: '直角梯形四棱锥 · 线面平行',
    statement: '见输入题干',
    geometry: {
      type: 'custom_polyhedron',
      vertices: {
        A: [0, 0, 0],
        B: [Math.sqrt(3), 0, 0],
        C: [1, 2, 0],
        D: [0, 2, 0],
        P: [0, 0, 2],
      },
      faces: [['A', 'B', 'C', 'D'], ['P', 'A', 'B'], ['P', 'B', 'C'], ['P', 'C', 'D'], ['P', 'D', 'A']],
      originVertex: 'A',
      highlightTargets: {
        taskType: 'line_plane_angle',
        line: ['A', 'D'],
        plane1: { label: '面PBC', points: ['P', 'B', 'C'] },
      },
      representative: true,
      assumptions: ['取 AD=2 作代表性探究。'],
    },
    parameter: { min: 0, max: 1, initial: 0 },
    fixedPoints: [],
    mode: { kind: 'custom_polyhedron' },
    exploration: [
      { title: '审题识图', question: '先辨认直角梯形底面与线面平行目标。' },
      { title: '辅助构造', question: '在底面内找出与 AD 平行的线段。' },
      { title: '建系验证', question: '利用 AD⊥PB 检验顶点坐标与平行方向。' },
    ],
  }
  const singlePart2Statement = [
    '在四棱锥 P-ABCD 中，底面 ABCD 为直角梯形，AB=√3，CD=1，PA=2，PA⊥平面 ABCD。',
    '(2) 当 AD⊥DC 且二面角 A-CP-D 的正弦值为 √42/7 时，求棱 AD 的长度。',
  ].join('\n')
  const part2SceneDsl = {
    version: 1,
    title: '直角梯形四棱锥 · 二面角定边',
    statement: '见输入题干',
    geometry: {
      type: 'custom_polyhedron',
      vertices: {
        A: [0, 0, 0],
        B: [Math.sqrt(3), 0, 0],
        C: [1, Math.sqrt(3), 0],
        D: [0, Math.sqrt(3), 0],
        P: [0, 0, 2],
      },
      faces: [['A', 'B', 'C', 'D'], ['P', 'A', 'B'], ['P', 'B', 'C'], ['P', 'C', 'D'], ['P', 'D', 'A']],
      originVertex: 'A',
      highlightTargets: {
        taskType: 'dihedral',
        plane1: { label: '面ACP', points: ['A', 'C', 'P'] },
        plane2: { label: '面CPD', points: ['C', 'P', 'D'] },
        hinge: ['C', 'P'],
        sidePoints: ['A', 'D'],
      },
      representative: false,
      assumptions: [],
    },
    parameter: { min: 0, max: 1, initial: 0 },
    fixedPoints: [],
    mode: { kind: 'custom_polyhedron' },
    exploration: [
      { title: '审题识图', question: '定位公共棱 CP 与两侧半平面。' },
      { title: '辅助构造', question: '利用 AD⊥DC 设出棱 AD 的长度。' },
      { title: '建系验证', question: '列出二面角 A-CP-D 正弦值方程。' },
    ],
  }

  const compilerRequests = []
  const f = await fixture(t, async (_req, res, body) => {
    const system = body?.messages?.[0]?.content ?? ''
    if (system.includes('标准化预处理器')) {
      const input = JSON.parse(body.messages[1].content).rawStatement
      if (input.includes('(1)') && input.includes('(2)')) {
        json(res, 200, envelope(JSON.stringify({
          normalizedStatement: twoPartStatement,
          subQuestions: [
            '(1) 当 AD⊥PB 时，证明直线 AD 平行于平面 PBC。',
            '(2) 当 AD⊥DC 且二面角 A-CP-D 的正弦值为 √42/7 时，求棱 AD 的长度。',
          ],
          explicitFacts: ['AB=√3', 'CD=1', 'PA=2', 'PA⊥平面ABCD', 'AD⊥PB', 'AD⊥DC', 'sin(二面角A-CP-D)=√42/7'],
          recommendedFocus: { subQuestionIndex: 1, taskHint: '求二面角A-CP-D对应的AD长度' },
        })))
        return
      }
      json(res, 200, envelope(JSON.stringify({
        normalizedStatement: singlePart2Statement,
        subQuestions: ['(2) 当 AD⊥DC 且二面角 A-CP-D 的正弦值为 √42/7 时，求棱 AD 的长度。'],
        explicitFacts: ['AB=√3', 'CD=1', 'PA=2', 'PA⊥平面ABCD', 'AD⊥DC', 'sin(二面角A-CP-D)=√42/7'],
        recommendedFocus: { subQuestionIndex: 0, taskHint: '求二面角A-CP-D对应的AD长度' },
      })))
      return
    }
    const ctx = JSON.parse(body.messages[1].content)
    compilerRequests.push(ctx)
    json(res, 200, envelope(JSON.stringify({
      supported: true,
      sceneDsl: ctx.statement.includes('√42/7') ? part2SceneDsl : part1SceneDsl,
    })))
  }, { preNormalize: true })

  const reply1 = await f.service.parseProblem(twoPartStatement)
  assert.equal(reply1.ok, true)
  assert.equal(compilerRequests.length, 1)
  assert.match(compilerRequests[0].statement, /AD⊥PB/)
  assert.doesNotMatch(compilerRequests[0].statement, /√42\/7|AD⊥DC/)
  assert.doesNotMatch(JSON.stringify(compilerRequests[0].normalizedProblem ?? {}), /√42\/7|AD⊥DC/)
  assert.equal(compilerRequests[0].normalizedProblem?.recommendedFocus?.subQuestionIndex, 0)
  assert.match(reply1.sceneDsl.statement, /\(1\).*AD⊥PB/s)
  assert.match(reply1.sceneDsl.statement, /\(2\).*√42\/7/s)
  assert.equal(reply1.sceneDsl.pedagogyPlan?.subQuestions?.length, 2)
  assert.deepEqual(
    reply1.sceneDsl.pedagogyPlan?.subQuestionScopes?.map(s => ({
      index: s.index,
      independentGeometry: s.independentGeometry,
      modeled: s.modeled,
    })),
    [
      { index: 0, independentGeometry: true, modeled: true },
      { index: 1, independentGeometry: true, modeled: false },
    ],
  )

  const reply2 = await f.service.parseProblem(singlePart2Statement)
  assert.equal(reply2.ok, true)
  assert.equal(compilerRequests.length, 2)
  assert.match(compilerRequests[1].statement, /√42\/7/)
  assert.equal(reply2.sceneDsl.geometry.highlightTargets.taskType, 'dihedral')
})
