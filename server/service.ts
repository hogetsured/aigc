import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { AuditLog, classifyValidationError, summarizePrompt } from './audit.ts'
import type { AuditEntry, ProblemImageSummary, ValidationErrorKind } from './audit.ts'
import { CompileCache, buildCompileCacheKey, hashPrompt } from './compileCache.ts'
import { CompileConcurrencyGate, DailyBudgetTracker } from './guards.ts'
import type { CompileProgressUpdate } from '../shared/compileProgress.ts'
import { systemPrompt } from './prompt.ts'
import { buildFallbackReply, record, targetLevel, validatePedagogyJson } from '../shared/socratic.ts'
import type { FallbackReason, GuideReply, GuideRequest, HealthReply } from '../shared/socratic.ts'
import type { ServerConfig } from './config.ts'
import { compileLocalProblem, isUnsupportedFamily, problemCompileTimeoutMessage, validateCompiledProblem } from '../shared/problemCompiler.ts'
import type { ParseProblemReply } from '../shared/problemCompiler.ts'
import { compilationContext, compilerPrompt } from './compilerPrompt.ts'
import { normalizerPrompt, validateNormalizedProblem } from './normalizerPrompt.ts'
import type { NormalizedProblemHint } from './normalizerPrompt.ts'
import { modeledProblemText, pastedFormulaIssue } from '../shared/customProblem.ts'
import { readProblemPlan } from '../src/engine/pedagogyPlan.ts'
import { normalizeProblemText } from '../shared/problemNormalizer.ts'
import { MAX_PROBLEM_IMAGE_BYTES } from '../shared/problemExtraction.ts'
import type { ExtractProblemReply, ExtractProblemRequest } from '../shared/problemExtraction.ts'
import { surfaceUnsupportedImageMessage, surfaceVisionPrompt, unsupportedImageMessage, visionPrompt } from './visionPrompt.ts'
import { compileLocalSurfaceProblem, surfaceCompileTimeoutMessage, validateCompiledSurface } from '../shared/surfaceCompiler.ts'
import type { ParseSurfaceReply } from '../shared/surfaceCompiler.ts'
import { surfaceCompilerPrompt } from './surfacePrompt.ts'
import { buildSurfaceFallbackReply, createSurfaceGuideSnapshot, validateSurfaceGuideJson } from '../shared/surfaceGuide.ts'
import type { SurfaceGuideReply, SurfaceGuideRequest } from '../shared/surfaceGuide.ts'
import type { SceneDSL } from '../src/engine/sceneDsl.ts'
import type { SurfaceDSL } from '../shared/surfaceCompiler.ts'
import { surfaceGuidePrompt } from './surfaceGuidePrompt.ts'

export function sanitizePublicModel(model: string): string {
  return model.trim().replace(/^[a-z0-9_-]+:/i, '')
}

type CachedCompileEntry =
  | { domain: 'polyhedron'; rawModel: string; dsl: SceneDSL }
  | { domain: 'surface'; rawModel: string; dsl: SurfaceDSL }

const POLYHEDRON_PROMPT_HASH = hashPrompt(`${compilerPrompt()}\n${normalizerPrompt()}\npart1-scoped-v1`)
const SURFACE_PROMPT_HASH = hashPrompt(surfaceCompilerPrompt())

type Generation<T> = { ok: true; value: T; model: string; requestId: string; auditRecorded: boolean } | { ok: false; reason: FallbackReason; model: string; requestId: string; auditRecorded?: boolean }
type ImageContent = [{ type: 'text'; text: string }, { type: 'image_url'; image_url: { url: string } }]
type GenerationJob<T> = { system: string; validate: (raw: unknown) => T } & (
  { toolName: 'extract-problem.chat.completions'; user: ImageContent; summary: (result: T | undefined) => ProblemImageSummary }
  | { toolName: Exclude<AuditEntry['toolName'], 'extract-problem.chat.completions'>; user: unknown; summary: ReturnType<typeof summarizePrompt> }
)
interface ServiceOptions { fetch?: typeof fetch; timeoutMs?: number; parseTimeoutMs?: number; fallbackParseTimeoutMs?: number; normalizeTimeoutMs?: number; visionTimeoutMs?: number; healthTimeoutMs?: number; now?: () => Date }
interface GenerateOptions<T = unknown> {
  model?: string
  maxValidationAttempts?: number
  timeoutMs?: number
  requestId?: string
  suppressDegrade?: boolean
  escalated?: boolean
  extractRepresentative?: (value: T) => boolean | undefined
  onRetry?: (attempt: number, kind: 'validation-repair' | 'transient-retry') => void
}
export interface CompileOptions {
  bypassCache?: boolean
  onProgress?: (update: Omit<CompileProgressUpdate, 'elapsedMs'>) => void
}

function repairJsonSyntax(text: string): string {
  let repaired = '', inString = false, previous = ''
  for (let i = 0; i < text.length; i++) {
    const char = text[i], next = text[i + 1] ?? ''
    if (inString) {
      if (char === '\\') {
        if (/^["\\/bfnrt]$/.test(next) || (next === 'u' && /^[\da-f]{4}$/i.test(text.slice(i + 2, i + 6)))) {
          repaired += char + next
          i++
        } else {
          repaired += '\\\\'
        }
        continue
      }
      if (char === '\n' || char === '\r') {
        repaired += '\\n'
        if (char === '\r' && next === '\n') i++
        continue
      }
      if (char === '"') inString = false
    } else {
      if (char === ',' && previous && !'[{,:'.includes(previous)) {
        let end = i + 1
        while (/[ \t\r\n]/.test(text[end] ?? '')) end++
        if (text[end] === '}' || text[end] === ']') continue
      }
      if (char === '"') inString = true
      if (!/[ \t\r\n]/.test(char)) previous = char
    }
    repaired += char
  }
  return repaired
}

function parseJsonCandidate(text: string): Record<string, unknown> {
  try { return record(JSON.parse(text)) }
  catch {
    return record(JSON.parse(repairJsonSyntax(text)))
  }
}

export function parseModelJson(raw: string, dslKey = 'sceneDsl'): unknown {
  const clean = raw.replace(/<think\b[^>]*>[\s\S]*?<\/think\s*>/gi, '').trim()
  if (/<\/?think\b/i.test(clean)) throw new Error('Unclosed thinking block')
  const contractKeys = [dslKey, 'supported', 'pedagogyReply', 'statement']
  let start = 0, depth = 0, inString = false, escaped = false
  let lastObject: Record<string, unknown> | undefined, contract: Record<string, unknown> | undefined
  for (let i = 0; i < clean.length; i++) {
    const char = clean[i]
    if (depth === 0) {
      if (char === '{') {
        let next = i + 1
        while (/\s/.test(clean[next] ?? '')) next++
        if (clean[next] === '"' || clean[next] === '}') { start = i; depth = 1 }
      }
      continue
    }
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
    } else if (char === '"') inString = true
    else if (char === '{') depth++
    else if (char === '}' && --depth === 0) {
      try {
        const candidate = parseJsonCandidate(clean.slice(start, i + 1))
        lastObject = candidate
        if (contractKeys.some(key => Object.hasOwn(candidate, key))) contract = candidate
      } catch { /* Balanced prose braces and malformed objects are skipped. */ }
    }
  }
  const result = contract ?? lastObject
  if (!result) {
    const detail = !clean ? '响应内容为空。' : depth > 0 ? 'JSON 对象未闭合。' : '未能解析合法的对象。'
    throw new Error('模型响应中没有完整且合法的 JSON 对象。' + detail)
  }
  return result
}
const unsupportedParameter = /unsupported|not.support|unknown|unrecognized|not.allowed|not.permitted|invalid|unexpected|extra|forbidden|不支持/i
function formatUnsupported(status: number, body: string): boolean {
  return [400, 422].includes(status) && /response[_ -]?format|json_object|json.mode|structured.output/i.test(body)
    && unsupportedParameter.test(body)
}
function contentText(choice: Record<string, unknown>): string {
  const message = record(choice.message)
  if (typeof message.content === 'string') return message.content
  if (Array.isArray(message.content)) return message.content.map(part => { const p = record(part); return typeof p.text === 'string' ? p.text : '' }).join('')
  throw new Error('Missing model content')
}

const imageSignatures = {
  'image/png': (bytes: Buffer) => bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  'image/jpeg': (bytes: Buffer) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  'image/webp': (bytes: Buffer) => bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
}

function imageMetadata(dataUrl: unknown) {
  if (typeof dataUrl !== 'string' || dataUrl.length > 32 + 4 * Math.ceil(MAX_PROBLEM_IMAGE_BYTES / 3)) return undefined
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/)
  if (!match || match[0].length !== dataUrl.length || match[2].length % 4 !== 0) return undefined
  const imageMime = match[1] as keyof typeof imageSignatures
  const data = Buffer.from(match[2], 'base64')
  if (data.length > MAX_PROBLEM_IMAGE_BYTES || !imageSignatures[imageMime](data) || data.toString('base64') !== match[2]) return undefined
  return { imageMime, imageBytes: data.length }
}

function validateExtractedProblem(raw: unknown, surface: boolean): ExtractProblemReply {
  const result = record(raw)
  if (result.supported === false) return { supported: false, message: surface ? surfaceUnsupportedImageMessage : unsupportedImageMessage }
  if (result.supported !== true || typeof result.statement !== 'string' || typeof result.diagramNotes !== 'string'
    || !Array.isArray(result.warnings) || !result.warnings.every(warning => typeof warning === 'string')) throw new Error('Invalid image extraction')
  const statement = surface ? result.statement.trim() : normalizeProblemText(result.statement).text
  if (!statement || statement.length > 4000 || result.diagramNotes.length > 1000) throw new Error('Invalid extracted text length')
  return { supported: true, statement, diagramNotes: result.diagramNotes.trim(),
    warnings: result.warnings.map((warning: string) => warning.trim().slice(0, 180)).filter(Boolean).slice(0, 6) }
}

export class GuideService {
  private audit: AuditLog
  private compileCache: CompileCache<CachedCompileEntry>
  private concurrencyGate: CompileConcurrencyGate
  private dailyBudget: DailyBudgetTracker
  private mode: HealthReply['mode'] = 'unverified'
  private lastSuccessAt: string | null = null
  private lastSuccessModel?: string
  private lastFailureReason: FallbackReason | null = null
  private healthCheckedAt = 0
  private pendingProbe: Promise<void> | null = null
  private generation = 0
  private baseUrl = ''
  private host = 'unconfigured'
  private usableKey: boolean
  private config: ServerConfig
  private options: ServiceOptions
  constructor(config: ServerConfig, options: ServiceOptions = {}) {
    this.config = config; this.options = options
    this.audit = new AuditLog(config.auditFile, config.apiKey)
    this.compileCache = new CompileCache({ filePath: config.compileCacheFile, maxEntries: config.compileCacheMaxEntries ?? 200 })
    this.concurrencyGate = new CompileConcurrencyGate(config.maxConcurrentCompiles ?? 8)
    this.dailyBudget = new DailyBudgetTracker(config.dailyBudget ?? 1500, options.now)
    this.usableKey = Boolean(config.apiKey && config.apiKey !== 'your_api_key_here')
    try {
      const url = new URL(config.baseUrl)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Invalid base URL')
      this.baseUrl = url.href.replace(/\/+$/, '')
      this.host = url.host
    } catch { this.mode = 'fallback' }
    if (!this.usableKey) this.mode = 'fallback'
  }
  private get fetcher() { return this.options.fetch ?? fetch }
  async health(): Promise<HealthReply> {
    if (this.usableKey && this.baseUrl && Date.now() - this.healthCheckedAt > 15_000) {
      if (!this.pendingProbe) this.pendingProbe = this.probe().finally(() => { this.pendingProbe = null })
      await this.pendingProbe
    }
    return { status: 'ok', model: this.mode === 'live' ? this.lastSuccessModel ?? this.config.model : this.config.model, baseUrlHost: this.host, hasKey: this.usableKey,
      mode: this.mode, upstreamAvailable: this.mode === 'live', lastSuccessAt: this.lastSuccessAt,
      ...(this.mode === 'fallback' && this.lastFailureReason ? { fallbackReason: this.lastFailureReason } : {}) }
  }
  private async probe() {
    const generation = this.generation
    let state: HealthReply['mode'] = this.mode === 'live' ? 'live' : 'unverified'
    let failure: FallbackReason | null = null
    try {
      const response = await this.fetcher(`${this.baseUrl}/models`, { headers: { Authorization: `Bearer ${this.config.apiKey}` }, signal: AbortSignal.timeout(this.options.healthTimeoutMs ?? 5000), redirect: 'error' })
      // Authenticated inventory access is useful even when a gateway omits model aliases.
      if (response.status === 401 || response.status === 403) { state = 'fallback'; failure = 'upstream-error' }
      await response.body?.cancel()
    } catch (error) {
      // A slow inventory endpoint cannot disprove a successful generation.
      if (!(error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))) {
        state = 'fallback'; failure = 'upstream-unavailable'
      }
    }
    if (generation !== this.generation) return
    this.mode = state
    this.lastFailureReason = failure
    this.healthCheckedAt = Date.now()
  }
  async guide(request: GuideRequest, callerSignal?: AbortSignal): Promise<GuideReply> {
    if (!this.dailyBudget.consume()) {
      return { ...buildFallbackReply(request, 'upstream-unavailable', sanitizePublicModel(this.config.model), randomUUID()), error: 'daily-budget-exceeded' }
    }
    const context = request.intent === 'stage' ? { ...request, history: [], subQuestionIndex: undefined } : request
    const result = await this.generateJson({ system: systemPrompt(context), user: context, validate: raw => validatePedagogyJson(raw, context), toolName: 'socratic-guide.chat.completions', summary: summarizePrompt(context, targetLevel(context)) }, callerSignal)
    const publicModel = sanitizePublicModel(result.model)
    return result.ok ? { ...result.value, mode: 'live', model: publicModel, requestId: result.requestId, auditRecorded: result.auditRecorded } : { ...buildFallbackReply(request, result.reason, publicModel, result.requestId), auditRecorded: result.auditRecorded }
  }
  async guideSurface(request: SurfaceGuideRequest, callerSignal?: AbortSignal): Promise<SurfaceGuideReply> {
    if (!this.dailyBudget.consume()) {
      return { ...buildSurfaceFallbackReply(request, 'upstream-unavailable', sanitizePublicModel(this.config.model), randomUUID()), error: 'daily-budget-exceeded' }
    }
    const { question, mode, axes, showProjection, showSpheres, intent } = request
    const history = intent === 'stage' ? [] : request.history
    const snapshot = createSurfaceGuideSnapshot(request)
    const result = await this.generateJson({
      system: surfaceGuidePrompt(request),
      user: { question, history, mode, axes, showProjection, showSpheres, ...(intent === 'stage' ? { intent } : {}), snapshot },
      validate: raw => validateSurfaceGuideJson(raw, request),
      toolName: 'surface-guide.chat.completions',
      summary: { presetId: snapshot.kind, currentStep: 0, targetLevel: 0, parameter: { symbol: 't', value: snapshot.param },
        questionCharacters: question.length, historyMessages: history.length, pointNames: [] },
    }, callerSignal)
    const publicModel = sanitizePublicModel(result.model)
    const { requestId, auditRecorded } = result
    if (result.ok) return { ...result.value, mode: 'live', model: publicModel, requestId, auditRecorded }
    return { ...buildSurfaceFallbackReply(request, result.reason, publicModel, requestId), auditRecorded }
  }
  private async normalizeProblemWithAi(statement: string, diagramNotes: string | undefined, callerSignal?: AbortSignal): Promise<NormalizedProblemHint | undefined> {
    if (!this.config.preNormalize || !this.usableKey || !this.baseUrl || isUnsupportedFamily(statement)) return undefined
    const result = await this.generateJson({
      system: normalizerPrompt(),
      user: { rawStatement: statement, ...(diagramNotes?.trim() ? { diagramNotes: diagramNotes.trim() } : {}) },
      validate: validateNormalizedProblem,
      toolName: 'normalize-problem.chat.completions',
      summary: { presetId: 'scene-dsl-normalizer', currentStep: 0, targetLevel: 0, parameter: { symbol: 'none', value: 0 }, questionCharacters: statement.length, historyMessages: 0, pointNames: [] },
    }, callerSignal)
    return result.ok ? result.value : undefined
  }
  async parseProblem(statement: string, callerSignal?: AbortSignal, diagramNotes?: string, compileOptions?: CompileOptions): Promise<ParseProblemReply> {
    const pasteIssue = pastedFormulaIssue(statement)
    const primaryModel = this.config.compileModel?.trim() || this.config.model
    if (pasteIssue) return { ok: false, message: pasteIssue, mode: 'fallback', model: sanitizePublicModel(primaryModel), requestId: randomUUID() }
    statement = normalizeProblemText(statement).text
    if (!statement) return { ok: false, message: '请输入有效题干。', mode: 'fallback', model: sanitizePublicModel(primaryModel), requestId: randomUUID() }
    const rawFallback = this.config.compileFallbackModel?.trim()
    const fallbackModel = rawFallback && rawFallback !== primaryModel ? rawFallback : undefined
    const cacheKey = buildCompileCacheKey({
      domain: 'polyhedron',
      normalizedStatement: statement,
      diagramNotes: diagramNotes?.trim() ?? '',
      primaryModel,
      fallbackModel: fallbackModel ?? '',
      promptHash: POLYHEDRON_PROMPT_HASH,
    })
    if (!compileOptions?.bypassCache) {
      const hit = await this.compileCache.get(cacheKey)
      if (hit && hit.domain === 'polyhedron') {
        const requestId = randomUUID()
        const auditRecorded = await this.audit.append({
          timestamp: new Date().toISOString(), requestId, model: hit.rawModel, attempt: 0,
          responseFormat: true, status: 200, outcome: 'cache-hit',
          durationMs: 0, cacheHit: true,
          ...(hit.dsl.geometry.type === 'custom_polyhedron' ? { representative: hit.dsl.geometry.representative } : {}),
          toolName: 'parse-problem.chat.completions',
          promptSummary: { presetId: 'scene-dsl-compiler', currentStep: 0, targetLevel: 0, parameter: { symbol: 'none', value: 0 }, questionCharacters: statement.length, historyMessages: 0, pointNames: [] },
        })
        return { ok: true, sceneDsl: hit.dsl, mode: 'live', cached: true, model: sanitizePublicModel(hit.rawModel), requestId, auditRecorded }
      }
    }
    if (!this.concurrencyGate.tryAcquire()) {
      return { ok: false, message: '当前 AI 建模请求较多，请稍候几秒再试。', mode: 'fallback', model: sanitizePublicModel(primaryModel), requestId: randomUUID(), error: 'concurrency-limited', httpStatus: 503 }
    }
    try {
      if (!this.dailyBudget.consume()) {
        return { ok: false, message: '今日 AI 体验额度已达上限，当前可继续使用经典母题与离线功能。', mode: 'fallback', model: sanitizePublicModel(primaryModel), requestId: randomUUID(), error: 'daily-budget-exceeded', httpStatus: 429 }
      }
      if (this.config.preNormalize && this.usableKey && this.baseUrl && !isUnsupportedFamily(statement)) {
        compileOptions?.onProgress?.({ stage: 'normalizing', detail: '正在标准化题干与小问结构…' })
      }
      const normalized = await this.normalizeProblemWithAi(statement, diagramNotes, callerSignal)
      const effectiveStatement = normalized?.normalizedStatement || statement
      const normalizedEffective = normalizeProblemText(effectiveStatement).text
      const parentPlan = readProblemPlan(normalizedEffective)
      const hasIndependentGeometry = Boolean(parentPlan.subQuestionScopes?.some(scope => scope.independentGeometry))
      const compileStatement = hasIndependentGeometry ? modeledProblemText(normalizedEffective, 0) : effectiveStatement
      const normalizedRaw = normalizeProblemText(statement).text
      const scopedRaw = modeledProblemText(normalizedRaw, 0)
      const compileRaw = hasIndependentGeometry
        ? (scopedRaw !== normalizedRaw ? scopedRaw : compileStatement)
        : statement
      const compileNormalized: NormalizedProblemHint | undefined = hasIndependentGeometry && normalized
        ? {
            normalizedStatement: compileStatement,
            ...(normalized.subQuestions?.length ? { subQuestions: normalized.subQuestions.slice(0, 1) } : {}),
            recommendedFocus: { subQuestionIndex: 0 },
          }
        : normalized
      const deepCompile = (this.config.compileThinking ?? 'enabled') === 'enabled' || Boolean(this.config.compileReasoningEffort)
      const compilerJob: GenerationJob<ReturnType<typeof validateCompiledProblem>> = {
        system: compilerPrompt(), user: compilationContext(compileRaw, diagramNotes, compileNormalized),
        validate: raw => validateCompiledProblem(raw, compileStatement, { originalStatement: compileRaw, subQuestions: compileNormalized?.subQuestions }),
        toolName: 'parse-problem.chat.completions',
        summary: { presetId: 'scene-dsl-compiler', currentStep: 0, targetLevel: 0, parameter: { symbol: 'none', value: 0 }, questionCharacters: statement.length, historyMessages: 0, pointNames: [] },
      }
      const extractRepresentative = (value: ReturnType<typeof validateCompiledProblem>) =>
        value.ok && value.sceneDsl.geometry.type === 'custom_polyhedron' ? value.sceneDsl.geometry.representative : undefined
      const onRetry: GenerateOptions['onRetry'] = (attempt, kind) => {
        if (kind === 'validation-repair') {
          compileOptions?.onProgress?.({ stage: 'repairing', attempt, detail: `几何校验发现偏差，正在自动修复（第 ${attempt} 轮）…` })
        }
      }
      compileOptions?.onProgress?.({ stage: 'compiling_primary', attempt: 1, detail: '正在推导三维坐标与校验拓扑…' })
      let result = fallbackModel
        ? await this.generateJson(compilerJob, callerSignal, {
          maxValidationAttempts: 2, timeoutMs: this.options.parseTimeoutMs ?? (deepCompile ? 110_000 : 55_000), suppressDegrade: true,
          extractRepresentative, onRetry,
        })
        : await this.generateJson(compilerJob, callerSignal, { extractRepresentative, onRetry })
      if (fallbackModel && !result.ok && !callerSignal?.aborted && result.reason !== 'missing-key' && result.reason !== 'invalid-config') {
        compileOptions?.onProgress?.({ stage: 'escalating_fallback', attempt: 1, detail: '主模型未通过校验，正在切换备用模型深度推导…' })
        const escalated = await this.generateJson(compilerJob, callerSignal, {
          model: fallbackModel, maxValidationAttempts: 2, timeoutMs: this.options.fallbackParseTimeoutMs ?? (deepCompile ? 120_000 : 55_000),
          requestId: result.requestId, suppressDegrade: false, escalated: true, extractRepresentative, onRetry,
        })
        const auditRecorded = result.auditRecorded !== false && escalated.auditRecorded !== false
        result = { ...escalated, auditRecorded }
      }
      const metadata = { model: sanitizePublicModel(result.model), requestId: result.requestId, auditRecorded: result.auditRecorded }
      if (result.ok && result.value.ok) {
        const subQuestions = normalized?.subQuestions?.length ? normalized.subQuestions : parentPlan.subQuestions
        const subQuestionScopes = parentPlan.subQuestionScopes?.map(scope => ({ ...scope, modeled: scope.index === 0 }))
        const sceneDsl: SceneDSL = hasIndependentGeometry
          ? {
              ...result.value.sceneDsl,
              statement: normalizedRaw,
              pedagogyPlan: {
                ...result.value.sceneDsl.pedagogyPlan,
                ...(parentPlan.sharedStem !== undefined ? { sharedStem: parentPlan.sharedStem } : {}),
                subQuestions,
                ...(subQuestionScopes ? { subQuestionScopes } : {}),
                givenFacts: parentPlan.givenFacts,
              },
            }
          : result.value.sceneDsl
        await this.compileCache.set(cacheKey, { domain: 'polyhedron', rawModel: result.model, dsl: sceneDsl })
        return { ...result.value, sceneDsl, mode: 'live', ...metadata }
      }
      const local = compileLocalProblem(effectiveStatement)
      if (result.ok && !local.ok) return { ...result.value, mode: 'live', ...metadata }
      if (!result.ok && result.reason === 'timeout' && !local.ok) return { ok: false, message: problemCompileTimeoutMessage, mode: 'fallback', ...metadata }
      return { ...local, mode: 'fallback', ...metadata }
    } finally {
      this.concurrencyGate.release()
    }
  }
  async parseSurface(statement: string, callerSignal?: AbortSignal, diagramNotes?: string, compileOptions?: CompileOptions): Promise<ParseSurfaceReply> {
    const pasteIssue = pastedFormulaIssue(statement)
    const primaryModel = this.config.compileModel?.trim() || this.config.model
    const normalized = normalizeProblemText(statement).text
    const displayStatement = /(?<!\\)(?:\$\$|\$|\\\(|\\\[)/.test(statement)
      ? statement.trim().replace(/^\s*(\*{2,3}|_{2,3})([^\n]+?)\1\s*$/, '$2').trim()
      : normalized
    if (pasteIssue || !normalized) return { ok: false, message: pasteIssue ?? '请输入有效题干。', mode: 'fallback', model: sanitizePublicModel(primaryModel), requestId: randomUUID() }
    const rawFallback = this.config.compileFallbackModel?.trim()
    const fallbackModel = rawFallback && rawFallback !== primaryModel ? rawFallback : undefined
    const cacheKey = buildCompileCacheKey({
      domain: 'surface',
      normalizedStatement: normalized,
      diagramNotes: diagramNotes?.trim() ?? '',
      primaryModel,
      fallbackModel: fallbackModel ?? '',
      promptHash: SURFACE_PROMPT_HASH,
    })
    if (!compileOptions?.bypassCache) {
      const hit = await this.compileCache.get(cacheKey)
      if (hit && hit.domain === 'surface') {
        const requestId = randomUUID()
        const auditRecorded = await this.audit.append({
          timestamp: new Date().toISOString(), requestId, model: hit.rawModel, attempt: 0,
          responseFormat: true, status: 200, outcome: 'cache-hit',
          durationMs: 0, cacheHit: true, representative: Boolean(hit.dsl.symbolicAssumptions?.length),
          toolName: 'parse-surface.chat.completions',
          promptSummary: { presetId: 'surface-dsl-compiler', currentStep: 0, targetLevel: 0, parameter: { symbol: 'none', value: 0 }, questionCharacters: normalized.length, historyMessages: 0, pointNames: [] },
        })
        return { ok: true, surfaceDsl: hit.dsl, mode: 'live', cached: true, model: sanitizePublicModel(hit.rawModel), requestId, auditRecorded }
      }
    }
    if (!this.concurrencyGate.tryAcquire()) {
      return { ok: false, message: '当前 AI 建模请求较多，请稍候几秒再试。', mode: 'fallback', model: sanitizePublicModel(primaryModel), requestId: randomUUID(), error: 'concurrency-limited', httpStatus: 503 }
    }
    try {
      if (!this.dailyBudget.consume()) {
        return { ok: false, message: '今日 AI 体验额度已达上限，当前可继续使用经典母题与离线功能。', mode: 'fallback', model: sanitizePublicModel(primaryModel), requestId: randomUUID(), error: 'daily-budget-exceeded', httpStatus: 429 }
      }
      const deepCompile = (this.config.compileThinking ?? 'enabled') === 'enabled' || Boolean(this.config.compileReasoningEffort)
      const compilerJob: GenerationJob<ParseSurfaceReply> = {
        system: surfaceCompilerPrompt(), user: { statement: normalized, ...(diagramNotes?.trim() ? { diagramNotes: diagramNotes.trim() } : {}) },
        validate: raw => validateCompiledSurface(raw, displayStatement), toolName: 'parse-surface.chat.completions',
        summary: { presetId: 'surface-dsl-compiler', currentStep: 0, targetLevel: 0, parameter: { symbol: 'none', value: 0 }, questionCharacters: normalized.length, historyMessages: 0, pointNames: [] },
      }
      const extractRepresentative = (value: ParseSurfaceReply) =>
        value.ok ? Boolean(value.surfaceDsl.symbolicAssumptions?.length) : undefined
      const onRetry: GenerateOptions['onRetry'] = (attempt, kind) => {
        if (kind === 'validation-repair') {
          compileOptions?.onProgress?.({ stage: 'repairing', attempt, detail: `曲面边界校验发现偏差，正在自动修复（第 ${attempt} 轮）…` })
        }
      }
      compileOptions?.onProgress?.({ stage: 'compiling_primary', attempt: 1, detail: '正在编译空间曲面与积分边界…' })
      let result = await this.generateJson(compilerJob, callerSignal, fallbackModel ? {
        model: primaryModel, maxValidationAttempts: 2, timeoutMs: this.options.parseTimeoutMs ?? (deepCompile ? 110_000 : 55_000), suppressDegrade: true,
        extractRepresentative, onRetry,
      } : { model: primaryModel, extractRepresentative, onRetry })
      if (fallbackModel && !result.ok && !callerSignal?.aborted && result.reason !== 'missing-key' && result.reason !== 'invalid-config') {
        compileOptions?.onProgress?.({ stage: 'escalating_fallback', attempt: 1, detail: '主模型未通过校验，正在切换备用模型深度编译…' })
        const escalated = await this.generateJson(compilerJob, callerSignal, {
          model: fallbackModel, maxValidationAttempts: 2, timeoutMs: this.options.fallbackParseTimeoutMs ?? (deepCompile ? 120_000 : 55_000),
          requestId: result.requestId, escalated: true, extractRepresentative, onRetry,
        })
        result = { ...escalated, auditRecorded: result.auditRecorded !== false && escalated.auditRecorded !== false }
      }
      const metadata = { model: sanitizePublicModel(result.model), requestId: result.requestId, auditRecorded: result.auditRecorded }
      if (result.ok) {
        if (result.value.ok) await this.compileCache.set(cacheKey, { domain: 'surface', rawModel: result.model, dsl: result.value.surfaceDsl })
        return { ...result.value, mode: 'live', ...metadata }
      }
      if (callerSignal?.aborted) return { ok: false, message: '曲面建模请求已取消。', mode: 'fallback', ...metadata }
      const local = compileLocalSurfaceProblem(normalized)
      if (!local.ok && result.reason === 'timeout') return { ok: false, message: surfaceCompileTimeoutMessage, mode: 'fallback', ...metadata }
      return { ...local, mode: 'fallback', ...metadata }
    } finally {
      this.concurrencyGate.release()
    }
  }
  async extractProblem(input: ExtractProblemRequest, callerSignal?: AbortSignal): Promise<ExtractProblemReply> {
    const domain = input?.domain
    if (domain !== undefined && domain !== 'polyhedron' && domain !== 'surface') {
      return { supported: false, reason: 'invalid-input', message: '识图领域参数无效。' }
    }
    const metadata = imageMetadata(input?.imageDataUrl)
    if (!metadata) return { supported: false, reason: 'invalid-input', message: '请上传 5 MB 以内的 PNG、JPEG 或 WebP 图片。' }
    const { hint, imageDataUrl } = input
    if (hint !== undefined && (typeof hint !== 'string' || hint.length > 500)) {
      return { supported: false, reason: 'invalid-input', message: '识图补充说明须为不超过 500 字的文字。' }
    }
    if (!this.dailyBudget.consume()) {
      return { supported: false, reason: 'daily-budget-exceeded', message: '今日 AI 体验额度已达上限，请直接粘贴题干文字或明日再试。' }
    }
    const surface = domain === 'surface'
    const task = surface ? '转录这张图片中的空间曲面、旋转体或重积分题目。' : '转录这张图片中的立体几何题目。'
    const result = await this.generateJson({ system: surface ? surfaceVisionPrompt() : visionPrompt(), toolName: 'extract-problem.chat.completions',
      user: [{ type: 'text', text: JSON.stringify({ task, hint: hint?.trim() ?? '' }) },
        { type: 'image_url', image_url: { url: imageDataUrl } }],
      validate: raw => validateExtractedProblem(raw, surface),
      summary: value => ({ ...metadata, extractedCharacters: value?.supported ? value.statement.length : 0 }),
    }, callerSignal)
    if (result.ok) return result.value
    const message = result.reason === 'missing-key' || result.reason === 'invalid-config' ? '图片识别需要连接 AI，可先粘贴或输入题干。'
      : result.reason === 'timeout' ? '图片识别超时，请重试或直接粘贴题干。'
      : result.reason === 'invalid-model-response' ? '图片识别未能读取完整题干，请换一张清晰图片或粘贴文字。'
      : '图片识别暂时不可用，请稍后重试或直接粘贴题干。'
    return { supported: false, message }
  }
  private async generateJson<T>(job: GenerationJob<T>, callerSignal?: AbortSignal, overrides?: GenerateOptions<T>): Promise<Generation<T>> {
    const requestId = overrides?.requestId ?? randomUUID()
    const vision = job.toolName === 'extract-problem.chat.completions'
    const surface = job.toolName === 'parse-surface.chat.completions'
    const compiling = job.toolName === 'parse-problem.chat.completions' || surface
    const dslKey = surface ? 'surfaceDsl' : 'sceneDsl'
    const normalizing = job.toolName === 'normalize-problem.chat.completions'
    const model = overrides?.model ?? ((vision && this.config.visionModel) || (compiling && this.config.compileModel) || this.config.model)
    const fallback = (reason: FallbackReason) => {
      if (!vision && !normalizing && !callerSignal?.aborted && !overrides?.suppressDegrade) {
        this.mode = 'fallback'; this.lastFailureReason = reason; this.healthCheckedAt = Date.now(); this.generation++
      }
      return { ok: false as const, reason, model, requestId }
    }
    if (callerSignal?.aborted) return fallback('timeout')
    if (!this.usableKey) return fallback('missing-key')
    if (!this.baseUrl) return fallback('invalid-config')
    const officialDeepSeek = new URL(this.baseUrl).hostname === 'api.deepseek.com'
    const compileThinking = compiling && (this.config.compileThinking ?? 'enabled') === 'enabled'
    const reasoningEffort = compiling ? this.config.compileReasoningEffort : undefined
    const deepCompile = compileThinking || Boolean(reasoningEffort)
    let reasoningParameters = officialDeepSeek ? { thinking: { type: compileThinking ? 'enabled' : 'disabled' } }
      : reasoningEffort ? { reasoning_effort: reasoningEffort } : undefined
    const duration = overrides?.timeoutMs ?? (vision ? this.options.visionTimeoutMs ?? 45_000 : normalizing ? this.options.normalizeTimeoutMs ?? 20_000 : compiling ? this.options.parseTimeoutMs ?? (deepCompile ? 180_000 : 55_000) : this.options.timeoutMs ?? 45_000)
    const timeout = AbortSignal.timeout(duration)
    const signal = callerSignal ? AbortSignal.any([timeout, callerSignal]) : timeout
    const messages = [
      { role: 'system', content: job.system },
      { role: 'user', content: vision ? job.user : JSON.stringify(job.user) },
    ]
    let auditRecorded = true
    let useResponseFormat = true
    let transientRetries = 0, guideRepaired = false
    const maxValidationAttempts = overrides?.maxValidationAttempts ?? 3
    for (let attempt = 1; ; attempt++) {
      const attemptStart = performance.now()
      const compilerCanRetry = compiling && attempt - transientRetries < maxValidationAttempts
      const requestedResponseFormat = useResponseFormat
      let status: number | null = null, outcome = 'transport-error', previousContent = ''
      let finishReason: unknown
      let caughtError: unknown
      let result: { value: T } | undefined, retry = false, failure: FallbackReason = 'upstream-unavailable'
      let transient = false, bodyReadFailed = false
      try {
        const response = await this.fetcher(`${this.baseUrl}/chat/completions`, {
          method: 'POST', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.config.apiKey}` },
          body: JSON.stringify({ model, messages, stream: false, temperature: normalizing ? 0 : compiling || vision ? 0.1 : 0.35, max_tokens: normalizing ? 1600 : vision ? 2048 : deepCompile || surface ? 24576 : 4096,
            ...reasoningParameters,
            ...(useResponseFormat ? { response_format: { type: 'json_object' } } : {}) }),
        })
        status = response.status
        let raw: string
        try {
          raw = await response.text()
        } catch (readError) {
          bodyReadFailed = true
          status = null
          throw readError
        }
        if (!response.ok) {
          transient = !vision && transientRetries < 1 && [502, 503, 504].includes(status)
          const dropFormat = (!compiling || compilerCanRetry) && useResponseFormat && formatUnsupported(status, raw)
          const dropReasoning = compilerCanRetry && reasoningParameters !== undefined && [400, 422].includes(status)
            && /reasoning[_ -]?effort|\bthinking\b/i.test(raw) && unsupportedParameter.test(raw)
          retry = transient || dropFormat || dropReasoning
          if (transient) transientRetries++
          if (dropFormat) useResponseFormat = false
          if (dropReasoning) reasoningParameters = undefined
          outcome = transient ? 'retry-transient-upstream' : dropReasoning ? 'retry-without-reasoning-parameters'
            : dropFormat ? 'retry-without-response-format' : 'upstream-error'
          failure = 'upstream-error'
        } else {
          outcome = 'invalid-model-response'; failure = 'invalid-model-response'
          const body = record(JSON.parse(raw))
          if (!Array.isArray(body.choices) || !body.choices.length) throw new Error('Missing choices')
          const choice = record(body.choices[0])
          finishReason = choice.finish_reason
          previousContent = contentText(choice)
          const parsed = job.validate(parseModelJson(previousContent, dslKey))
          outcome = 'success'
          result = { value: parsed }
        }
      } catch (error) {
        caughtError = error
        if (signal.aborted) { outcome = 'timeout-or-aborted'; failure = 'timeout' }
        else if (bodyReadFailed) {
          transient = !vision && transientRetries < 2
          retry = transient
          if (transient) transientRetries++
          outcome = transient ? 'retry-transient-upstream' : 'transport-error'
          failure = 'upstream-unavailable'
        } else if (status !== null) {
          outcome = 'invalid-model-response'; failure = 'invalid-model-response'
          if (compilerCanRetry && status >= 200 && status < 300) {
            retry = true; outcome = 'retry-validation-repair'
            if (finishReason === 'length') {
              if (reasoningParameters?.reasoning_effort === 'high') reasoningParameters = { ...reasoningParameters, reasoning_effort: 'medium' }
              messages.push({ role: 'user', content: JSON.stringify({
                validationError: '模型输出达到 max_tokens 上限被截断，未输出完整 JSON。',
                instruction: '上一轮因思考过长导致 JSON 截断。请大幅精简推导步骤，statement 固定填"见输入题干"，直接输出完整紧凑 JSON。不得提供测量答案。',
              }) })
            } else {
              let summary = previousContent.slice(0, 24_000)
              try {
                const previous = record(parseModelJson(previousContent, dslKey))
                // Return the declarative candidate, never a scratchpad or unrelated model fields.
                const candidate = previous[dslKey] ?? Object.fromEntries(Object.entries(previous).filter(([key]) => key !== 'scratchpad'))
                summary = JSON.stringify({ supported: previous.supported, [dslKey]: candidate }).slice(0, 24_000)
              } catch { /* A malformed JSON fragment is itself useful repair context. */ }
              const diagnostic = (error instanceof Error ? error.message : '模型JSON无效').slice(0, 2000)
              messages.push({ role: 'assistant', content: summary }, { role: 'user', content: JSON.stringify({
                validationError: diagnostic,
                instruction: surface
                  ? '确定性校验失败。依据原题修正 SurfaceDSL 的尺寸、投影或上下界表达式，逐项核对变量权限及上下界顺序，返回完整修正 JSON。不得改写题设或提供测量答案。'
                  : '确定性校验失败。依据原题修正上述JSON中的具体坐标、面拓扑或目标引用；逐项复核长度与闭合边界，返回完整修正JSON。不得改写题设，不得提供测量答案。',
              }) })
            }
          } else if (!vision && !compiling && !normalizing && status === 200 && !guideRepaired) {
            guideRepaired = true
            retry = true; outcome = 'retry-validation-repair'
            if (previousContent.trim()) messages.push({ role: 'assistant', content: previousContent.slice(0, 6000) })
            messages.push({ role: 'user', content: JSON.stringify({
              validationError: (error instanceof Error ? error.message : '模型 JSON 无效').slice(0, 320),
              instruction: job.toolName === 'surface-guide.chat.completions'
                ? '依据原请求与曲面快照修正回复。pedagogyReply 用纯文本和 KaTeX 行内公式，actionLabel 为非空文本，directives 为对象。按原约定填写相关场景指令，只返回完整且合法的 JSON 对象。'
                : '依据原请求与场景快照修正上述JSON中无效的点、面、参数引用或 JSON 语法（highlightFaces 填面名字符串数组如 ["A1B1C1D1"]，移动参数时不要引用瞬时交点）。只返回完整且合法的 JSON 对象。',
            }) })
          }
        }
      }
      const durationMs = Math.max(0, Math.round(performance.now() - attemptStart))
      let validationErrorKind: ValidationErrorKind | undefined
      if (outcome === 'retry-validation-repair' || outcome === 'invalid-model-response') {
        validationErrorKind = classifyValidationError(caughtError, finishReason)
      }
      const representative = result && overrides?.extractRepresentative ? overrides.extractRepresentative(result.value) : undefined
      const auditFields = {
        timestamp: new Date().toISOString(), requestId, model, attempt, responseFormat: requestedResponseFormat, status, outcome,
        durationMs,
        ...(overrides?.escalated ? { escalated: true } : {}),
        ...(typeof representative === 'boolean' ? { representative } : {}),
        ...(validationErrorKind ? { validationErrorKind } : {}),
      }
      const entry: AuditEntry = vision ? { ...auditFields, toolName: job.toolName, promptSummary: job.summary(result?.value) }
        : { ...auditFields, toolName: job.toolName, promptSummary: job.summary }
      auditRecorded = await this.audit.append(entry) && auditRecorded
      if (signal.aborted) return { ...fallback('timeout'), auditRecorded }
      if (result) {
        if ((!vision && !normalizing) || model === this.config.model) {
          this.lastSuccessModel = model
          this.mode = 'live'; this.lastFailureReason = null; this.lastSuccessAt = new Date().toISOString(); this.healthCheckedAt = Date.now(); this.generation++
        }
        return { ok: true, value: result.value, model, requestId, auditRecorded }
      }
      if (!retry) return { ...fallback(failure), auditRecorded }
      overrides?.onRetry?.(attempt + 1, transient ? 'transient-retry' : 'validation-repair')
      if (transient) {
        try { await delay(600, undefined, { signal }) }
        catch { return { ...fallback('timeout'), auditRecorded } }
      }
    }
  }
}
