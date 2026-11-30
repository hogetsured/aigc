import type { HealthReply, PublicHealthReply } from './socratic.ts'

/** Connection health is independent of the provenance of an earlier message. */
export function describeEngineStatus(health: PublicHealthReply | HealthReply | null, checked: boolean) {
  const state = (label: string, connected = false, detail = label) => ({ label, connected, detail })
  if (!checked) return state('正在检测 AI 连接…')
  if (!health) return state('离线演示模式 · 后端未连接')
  if (health.mode === 'live') return state('AI 引擎已连接', true)
  if ('hasKey' in health && (!health.hasKey || health.baseUrlHost === 'unconfigured')) return state('离线演示模式 · API 未配置')
  if (health.mode === 'unverified') return state('API 可访问 · 等待调用验证', false, '接口可访问；首次真实生成成功后显示绿点。')
  if ('fallbackReason' in health && health.fallbackReason === 'invalid-model-response') return state('AI 已响应 · 结果校验未通过', false, '模型已返回，但 JSON、几何或导播指令未通过校验；本次使用本地规则，不代表 API 断连。')
  if ('fallbackReason' in health && health.fallbackReason === 'timeout') return state('AI 响应超时 · 本地演示可用')
  return state('离线演示模式 · 本地演示可用')
}
