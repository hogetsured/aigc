import { config as dotenv } from 'dotenv'
import { fileURLToPath } from 'node:url'

export interface ServerConfig {
  port: number; host?: string; apiKey: string; baseUrl: string; model: string; visionModel?: string
  compileModel?: string; compileFallbackModel?: string; compileThinking: 'enabled' | 'disabled' | 'auto'; compileReasoningEffort?: string
  preNormalize?: boolean
  production: boolean; trustProxy?: boolean; distDir: string; auditFile: string
  allowedOrigins?: string[]; rateLimitPerMinute?: number; heavyRateLimitPerMinute?: number
  maxConcurrentCompiles?: number; dailyBudget?: number
  accessCode?: string; accessCookieSecret?: string
  compileCacheFile?: string; compileCacheMaxEntries?: number
}
function optionalNonNegInt(raw: string | undefined, fallback: number): number {
  const trimmed = raw?.trim()
  if (trimmed === undefined || trimmed === '') return fallback
  const n = Number(trimmed)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback
}
export function loadConfig(): ServerConfig {
  dotenv({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true })
  const port = Number(process.env.PORT ?? 3001)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be 1–65535')
  const production = process.env.NODE_ENV === 'production'
  const trustProxy = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY?.trim() ?? '')
  const host = process.env.HOST?.trim() || (production ? '0.0.0.0' : '127.0.0.1')
  const model = process.env.LLM_MODEL?.trim() || 'unconfigured'
  const compileModel = process.env.LLM_COMPILE_MODEL?.trim() || undefined
  const rawFallback = process.env.LLM_COMPILE_FALLBACK_MODEL?.trim() || undefined
  const effectivePrimary = compileModel ?? model
  const thinking = process.env.LLM_COMPILE_THINKING?.trim()
  const allowedOrigins = (process.env.ALLOWED_ORIGIN ?? '').split(',').map(s => s.trim()).filter(Boolean)
  const rateLimitPerMinute = optionalNonNegInt(process.env.AI_RATE_LIMIT_PER_MIN, 30)
  const heavyRateLimitPerMinute = optionalNonNegInt(process.env.AI_HEAVY_RATE_LIMIT_PER_MIN, 10)
  const maxConcurrentCompiles = optionalNonNegInt(process.env.AI_MAX_CONCURRENT_COMPILES, 8)
  const dailyBudget = optionalNonNegInt(process.env.AI_DAILY_BUDGET, 1500)
  const accessCode = process.env.ACCESS_CODE?.trim() || ''
  const accessCookieSecret = process.env.ACCESS_COOKIE_SECRET?.trim() || undefined
  const compileCacheFile = process.env.COMPILE_CACHE_FILE?.trim() || fileURLToPath(new URL('./compile_cache.local.json', import.meta.url))
  const compileCacheMaxEntries = optionalNonNegInt(process.env.COMPILE_CACHE_MAX_ENTRIES, 200) || 200
  const auditFile = process.env.AUDIT_LOG_FILE?.trim() || fileURLToPath(new URL('./aigc_audit_log.jsonl', import.meta.url))
  return {
    port, host, apiKey: process.env.LLM_API_KEY?.trim() ?? '', baseUrl: (process.env.LLM_BASE_URL ?? '').trim().replace(/\/+$/, ''),
    model, visionModel: process.env.VISION_MODEL?.trim() || model, production, trustProxy,
    compileModel, compileFallbackModel: rawFallback && rawFallback !== effectivePrimary ? rawFallback : undefined,
    compileThinking: thinking === 'disabled' || thinking === 'auto' ? thinking : 'enabled',
    compileReasoningEffort: process.env.LLM_COMPILE_REASONING_EFFORT?.trim() || undefined,
    preNormalize: process.env.LLM_PRE_NORMALIZE?.trim().toLowerCase() !== 'false',
    distDir: fileURLToPath(new URL('../dist', import.meta.url)), auditFile,
    allowedOrigins, rateLimitPerMinute, heavyRateLimitPerMinute, maxConcurrentCompiles, dailyBudget,
    accessCode, accessCookieSecret, compileCacheFile, compileCacheMaxEntries,
  }
}
