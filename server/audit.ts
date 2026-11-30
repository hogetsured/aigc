import { appendFile, chmod, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { GuideRequest } from '../shared/socratic.ts'

export type ProblemImageSummary = { imageMime: string; imageBytes: number; extractedCharacters: number }
interface PromptSummary {
  intent?: GuideRequest['intent']
  presetId: string; currentStep: number; targetLevel: number; parameter: { symbol: string; value: number }; questionCharacters: number; historyMessages: number; pointNames: string[]
}
export type ValidationErrorKind =
  | 'length-truncation'
  | 'json-syntax'
  | 'topology'
  | 'problem-facts'
  | 'surface-bounds'
  | 'schema-or-other'

export type AuditEntry = {
  timestamp: string; requestId: string; model: string
  attempt: number; responseFormat: boolean; status: number | null; outcome: string
  durationMs?: number
  cacheHit?: boolean
  escalated?: boolean
  representative?: boolean
  validationErrorKind?: ValidationErrorKind
} & ({ toolName: 'socratic-guide.chat.completions' | 'surface-guide.chat.completions' | 'parse-problem.chat.completions' | 'parse-surface.chat.completions' | 'normalize-problem.chat.completions'; promptSummary: PromptSummary }
  | { toolName: 'extract-problem.chat.completions'; promptSummary: ProblemImageSummary })

export function classifyValidationError(error: unknown, finishReason?: unknown): ValidationErrorKind {
  if (finishReason === 'length') return 'length-truncation'
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  if (/JSON|Unclosed thinking|Missing choices|Missing model content|SyntaxError/i.test(message)) return 'json-syntax'
  if (/非凸|闭合|V-E\+F|不共面|退化|棱表|重合|法向量为零/.test(message)) return 'topology'
  if (/题设应为|归一化残差|中点|直角梯形|目标点\/线\/面|动点|翻折|专用场景|固定家族/.test(message)) return 'problem-facts'
  if (/SurfaceDSL|上下界|曲面|投影|积分|旋转/.test(message)) return 'surface-bounds'
  return 'schema-or-other'
}

export function parseAuditLog(text: string): AuditEntry[] {
  const trimmed = text.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed)
    return Array.isArray(parsed) ? parsed as AuditEntry[] : []
  }
  const entries: AuditEntry[] = []
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim()
    if (!clean) continue
    try {
      const parsed: unknown = JSON.parse(clean)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) entries.push(parsed as AuditEntry)
    } catch { /* Ignore trailing partial line if an unclean shutdown occurred. */ }
  }
  return entries
}

/** Store only structural metadata, never user text, upstream bodies, headers or credentials. */
export class AuditLog {
  private queue: Promise<unknown> = Promise.resolve()
  private file: string
  private secret: string
  private ensuredMode = false
  constructor(file: string, secret: string) { this.file = file; this.secret = secret }
  append(entry: AuditEntry): Promise<boolean> {
    const task = this.queue.then(async () => {
      await mkdir(dirname(this.file), { recursive: true })
      let serialized = JSON.stringify(entry)
      if (this.secret) serialized = serialized.replaceAll(this.secret, '[REDACTED]')
      serialized = serialized.replace(/sk-[a-zA-Z0-9_-]{8,}/g, '[REDACTED]')
      await appendFile(this.file, `${serialized}\n`, { encoding: 'utf8', mode: 0o600 })
      if (!this.ensuredMode) {
        this.ensuredMode = true
        if (process.platform !== 'win32') await chmod(this.file, 0o600).catch(() => {})
      }
      return true
    }).catch(() => false)
    this.queue = task
    return task
  }
}

export function summarizePrompt(request: GuideRequest, level: number): PromptSummary {
  const state = request.sceneState
  return { intent: request.intent, presetId: state.presetId, currentStep: state.currentStep, targetLevel: level,
    parameter: { symbol: state.parameter.symbol, value: state.parameter.value }, questionCharacters: request.question.length,
    historyMessages: request.history.length, pointNames: Object.keys(state.points) }
}
