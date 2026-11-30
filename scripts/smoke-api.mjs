import assert from 'node:assert/strict'
import { buildPresetScene } from '../src/data/presets.ts'
import { createSceneFacts, validatePedagogyJson } from '../shared/socratic.ts'

const base = process.env.API_ORIGIN ?? 'http://127.0.0.1:3001'
const healthResponse = await fetch(`${base}/api/health`)
assert.equal(healthResponse.status, 200)
const health = await healthResponse.json()
console.log('health:', { status: health.status, mode: health.mode })
const request = {
  question: '我已观察底面交线，请提示下一步观察什么，并演示合适的辅助线，先不要给完整解答。',
  history: [], intent: 'next', sceneState: createSceneFacts(buildPresetScene('cube-mnp', .5), false, 1),
}
const response = await fetch(`${base}/api/socratic-guide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(35_000) })
assert.equal(response.status, 200)
const reply = await response.json()
validatePedagogyJson(reply, request)
assert.ok(['live', 'fallback'].includes(reply.mode))
console.log('guide:', { mode: reply.mode, reason: reply.reason, scaffoldLevel: reply.scaffoldLevel, actionLabel: reply.actionLabel, directives: reply.directives, auditRecorded: reply.auditRecorded })
console.log(reply.mode === 'live' ? '真实模型导播接口验证通过。' : '状态感知离线降级验证通过；请检查本地模型服务是否启动。')
