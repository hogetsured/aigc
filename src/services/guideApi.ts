import { buildFallbackReply, record, validatePedagogyJson } from '../../shared/socratic.ts'
import type { FallbackReason, GuideReply, GuideRequest, PublicHealthReply } from '../../shared/socratic'
import { compileLocalProblem, problemCompileTimeoutMessage } from '../../shared/problemCompiler.ts'
import type { ParseProblemReply } from '../../shared/problemCompiler'
import { compileLocalSurfaceProblem, surfaceCompileTimeoutMessage, validateSurfaceDSL } from '../../shared/surfaceCompiler.ts'
import type { ParseSurfaceReply } from '../../shared/surfaceCompiler'
import { buildSurfaceFallbackReply, validateSurfaceGuideJson } from '../../shared/surfaceGuide.ts'
import type { SurfaceGuideReply, SurfaceGuideRequest } from '../../shared/surfaceGuide'
import type { ExtractProblemReply, ExtractProblemRequest } from '../../shared/problemExtraction'
import type { CompileStage } from '../../shared/compileProgress'
import { validateSceneDSL } from '../engine/sceneDsl.ts'

export interface CompileProgressEvent {
  stage?: CompileStage
  detail?: string
  elapsedMs: number
}

async function readCompilePayload(response: Response, onProgress?: (event: CompileProgressEvent) => void): Promise<Record<string, unknown>> {
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('application/x-ndjson') || !response.body) {
    return record(await response.json())
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let finalPayload: unknown
  const processLine = (rawLine: string) => {
    const trimmed = rawLine.trim()
    if (!trimmed) return
    const event = JSON.parse(trimmed) as { type?: string; stage?: CompileStage; detail?: string; elapsedMs?: number; data?: unknown; message?: string }
    if (event.type === 'stage') {
      onProgress?.({ stage: event.stage, detail: event.detail, elapsedMs: typeof event.elapsedMs === 'number' ? event.elapsedMs : 0 })
    } else if (event.type === 'heartbeat') {
      onProgress?.({ elapsedMs: typeof event.elapsedMs === 'number' ? event.elapsedMs : 0 })
    } else if (event.type === 'result') {
      finalPayload = event.data
    } else if (event.type === 'error') {
      finalPayload = { ok: false, mode: 'fallback', model: '', requestId: '', message: event.message ?? '请求暂时无法处理，请重试。' }
    }
  }
  while (true) {
    const { value, done } = await reader.read()
    if (value) buffer += decoder.decode(value, { stream: !done })
    let nl = buffer.indexOf('\n')
    while (nl >= 0) {
      processLine(buffer.slice(0, nl))
      buffer = buffer.slice(nl + 1)
      nl = buffer.indexOf('\n')
    }
    if (done) break
  }
  const tail = decoder.decode()
  if (tail) buffer += tail
  if (buffer.trim()) processLine(buffer)
  if (finalPayload === undefined) throw new Error('Incomplete compile stream')
  return record(finalPayload)
}

const authListeners = new Set<() => void>()

export function subscribeAuthRequired(listener: () => void): () => void {
  authListeners.add(listener)
  return () => { authListeners.delete(listener) }
}

function notifyAuthRequired() {
  for (const listener of authListeners) listener()
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const data = record(await response.json())
    if (typeof data.message === 'string' && data.message.trim()) return data.message.slice(0, 400)
  } catch { /* ignore invalid error payload */ }
  return fallback
}

export async function submitAccessCode(code: string): Promise<{ ok: boolean; message?: string }> {
  try {
    const response = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
      signal: AbortSignal.timeout(10_000),
    })
    if (response.ok) return { ok: true }
    return { ok: false, message: await readErrorMessage(response, '访问口令不正确，请重试。') }
  } catch {
    return { ok: false, message: '网络异常，请稍后重试。' }
  }
}

export async function requestProblem(
  statement: string,
  signal: AbortSignal,
  diagramNotes?: string,
  options?: { bypassCache?: boolean; onProgress?: (event: CompileProgressEvent) => void },
): Promise<ParseProblemReply> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (options?.onProgress) headers.Accept = 'application/x-ndjson, application/json'
    const response = await fetch('/api/parse-problem', {
      method: 'POST',
      headers,
      body: JSON.stringify({ statement, diagramNotes, ...(options?.bypassCache ? { bypassCache: true } : {}) }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(250_000)]),
    })
    if (response.status === 401) {
      notifyAuthRequired()
      return { ok: false, message: await readErrorMessage(response, '请输入访问口令后继续使用 AI 建模。'), mode: 'fallback', model: '', requestId: '' }
    }
    if (response.status === 429 || response.status === 503) {
      return { ok: false, message: await readErrorMessage(response, '当前请求繁忙或已达上限，请稍后再试。'), mode: 'fallback', model: '', requestId: '' }
    }
    if (!response.ok) throw new Error('Compiler unavailable')
    const data = await readCompilePayload(response, options?.onProgress)
    if (!['live', 'fallback'].includes(data.mode as string)) throw new Error('Invalid mode')
    const metadata = { mode: data.mode as 'live' | 'fallback', model: typeof data.model === 'string' ? data.model : '', requestId: typeof data.requestId === 'string' ? data.requestId : '', auditRecorded: data.auditRecorded === true, ...(data.cached === true ? { cached: true } : {}) }
    if (data.ok === false && typeof data.message === 'string') return { ok: false, message: data.message.slice(0, 400), ...metadata }
    if (data.ok !== true) throw new Error('Invalid compilation')
    const sceneDsl = validateSceneDSL(data.sceneDsl)
    return { ok: true, sceneDsl, ...metadata }
  } catch (error) {
    if (signal.aborted) throw new DOMException('Canceled', 'AbortError')
    if (error instanceof Error && error.name === 'TimeoutError') return { ok: false, message: problemCompileTimeoutMessage, mode: 'fallback', model: '', requestId: '' }
    return { ...compileLocalProblem(statement), mode: 'fallback', model: '', requestId: '' }
  }
}

export async function requestSurface(
  statement: string,
  signal: AbortSignal,
  diagramNotes?: string,
  options?: { bypassCache?: boolean; onProgress?: (event: CompileProgressEvent) => void },
): Promise<ParseSurfaceReply> {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(250_000)])
  const fallback = { mode: 'fallback', model: '', requestId: '' } as const
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (options?.onProgress) headers.Accept = 'application/x-ndjson, application/json'
    const response = await fetch('/api/parse-surface', {
      method: 'POST',
      headers,
      body: JSON.stringify({ statement, diagramNotes, ...(options?.bypassCache ? { bypassCache: true } : {}) }),
      signal: requestSignal,
    })
    if (response.status === 401) {
      notifyAuthRequired()
      return { ok: false, message: await readErrorMessage(response, '请输入访问口令后继续使用 AI 曲面建模。'), ...fallback }
    }
    if (response.status === 429 || response.status === 503) {
      return { ok: false, message: await readErrorMessage(response, '当前请求繁忙或已达上限，请稍后再试。'), ...fallback }
    }
    if (!response.ok) throw new Error('Surface compiler unavailable')
    const data = await readCompilePayload(response, options?.onProgress)
    if (data.mode !== 'live' && data.mode !== 'fallback') throw new Error('Invalid mode')
    const metadata = { mode: data.mode, model: typeof data.model === 'string' ? data.model : '', requestId: typeof data.requestId === 'string' ? data.requestId : '', auditRecorded: data.auditRecorded === true, ...(data.cached === true ? { cached: true } : {}) } as const
    if (data.ok === false && typeof data.message === 'string') return { ok: false, message: data.message.slice(0, 400), ...metadata }
    if (data.ok !== true) throw new Error('Invalid compilation')
    try {
      return { ok: true, surfaceDsl: validateSurfaceDSL(data.surfaceDsl), ...metadata }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '曲面模型未通过几何校验。', ...metadata }
    }
  } catch (error) {
    if (signal.aborted) throw new DOMException('Canceled', 'AbortError')
    if ((error instanceof Error && error.name === 'TimeoutError') || requestSignal.reason?.name === 'TimeoutError') return { ok: false, message: surfaceCompileTimeoutMessage, ...fallback }
    return { ...compileLocalSurfaceProblem(statement), ...fallback }
  }
}

export async function requestProblemExtraction(input: ExtractProblemRequest, signal: AbortSignal): Promise<ExtractProblemReply> {
  try {
    const response = await fetch('/api/extract-problem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.any([signal, AbortSignal.timeout(50_000)]) })
    if (response.status === 413) return { supported: false, message: '图片过大，请裁剪题目后再试。' }
    if (response.status === 401) {
      notifyAuthRequired()
      return { supported: false, message: await readErrorMessage(response, '请输入访问口令后继续使用识图功能。') }
    }
    if (response.status === 429) {
      return { supported: false, message: await readErrorMessage(response, '识图请求过于频繁或今日额度已满，请直接粘贴题干文字。') }
    }
    if (!response.ok && response.status !== 400) throw new Error('Image extraction unavailable')
    const data = record(await response.json())
    if (data.supported === false && typeof data.message === 'string') return { supported: false, message: data.message.slice(0, 400) }
    if (!response.ok || data.supported !== true || typeof data.statement !== 'string' || !data.statement.trim() || data.statement.length > 4000
      || typeof data.diagramNotes !== 'string' || data.diagramNotes.length > 1000 || !Array.isArray(data.warnings)
      || !data.warnings.every(warning => typeof warning === 'string')) throw new Error('Invalid image extraction')
    return { supported: true, statement: data.statement, diagramNotes: data.diagramNotes, warnings: data.warnings }
  } catch {
    signal.throwIfAborted()
    return { supported: false, message: '图片识别暂时不可用，请重试或粘贴题干文字。' }
  }
}

export async function requestGuide(request: GuideRequest, signal: AbortSignal): Promise<GuideReply> {
  try {
    const response = await fetch('/api/socratic-guide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.any([signal, AbortSignal.timeout(50_000)]) })
    if (response.status === 401) { notifyAuthRequired(); throw new Error('Auth required') }
    if (!response.ok) throw new Error('API unavailable')
    const data = record(await response.json()), parsed = validatePedagogyJson(data, request)
    if (data.mode !== 'live' && data.mode !== 'fallback') throw new Error('Invalid response mode')
    const reason = ['missing-key', 'invalid-config', 'upstream-unavailable', 'upstream-error', 'timeout', 'invalid-model-response'].find(reason => reason === data.reason) as FallbackReason | undefined
    return { ...parsed, mode: data.mode, model: typeof data.model === 'string' ? data.model : '', requestId: typeof data.requestId === 'string' ? data.requestId : '', auditRecorded: data.auditRecorded === true, reason }
  } catch {
    if (signal.aborted) throw new DOMException('Request canceled', 'AbortError')
    return buildFallbackReply(request)
  }
}
export async function requestSurfaceGuide(request: SurfaceGuideRequest, signal: AbortSignal): Promise<SurfaceGuideReply> {
  try {
    const response = await fetch('/api/surface-guide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.any([signal, AbortSignal.timeout(50_000)]) })
    if (response.status === 401) { notifyAuthRequired(); throw new Error('Auth required') }
    if (!response.ok) throw new Error('Surface guide unavailable')
    const data = record(await response.json()), parsed = validateSurfaceGuideJson(data, request)
    if (data.mode !== 'live' && data.mode !== 'fallback') throw new Error('Invalid response mode')
    const reason = ['missing-key', 'invalid-config', 'upstream-unavailable', 'upstream-error', 'timeout', 'invalid-model-response'].find(item => item === data.reason) as FallbackReason | undefined
    return { ...parsed, mode: data.mode, model: typeof data.model === 'string' ? data.model : '', requestId: typeof data.requestId === 'string' ? data.requestId : '', auditRecorded: data.auditRecorded === true, reason }
  } catch {
    if (signal.aborted) throw new DOMException('Request canceled', 'AbortError')
    return buildSurfaceFallbackReply(request)
  }
}
export async function requestHealth(signal: AbortSignal): Promise<PublicHealthReply> {
  const response = await fetch('/api/health', { signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]), cache: 'no-store' })
  if (!response.ok) throw new Error('API unavailable')
  const data = record(await response.json())
  if (data.status !== 'ok' || !['live', 'fallback', 'unverified'].includes(data.mode as string)) throw new Error('Invalid health response')
  const authRequired = data.authRequired === true
  const authenticated = data.authenticated === true
  if (authRequired && !authenticated) notifyAuthRequired()
  return { status: 'ok', mode: data.mode as PublicHealthReply['mode'], ...(authRequired ? { authRequired: true, authenticated } : {}) }
}
