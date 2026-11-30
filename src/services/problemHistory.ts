import { cleanMathForMatching } from '../../shared/problemNormalizer.ts'
import { isLevel, record } from '../../shared/socratic.ts'
import { validateSurfaceDSL } from '../../shared/surfaceCompiler.ts'
import type { SurfaceDSL } from '../../shared/surfaceCompiler.ts'
import type { SurfaceGuideDirectives } from '../../shared/surfaceGuide.ts'
import type { GuideLevel } from '../data/presets.ts'
import { validateSceneDSL } from '../engine/sceneDsl.ts'
import type { SceneDSL } from '../engine/sceneDsl.ts'

export const PROBLEM_HISTORY_KEY = 'liji-zhijing:problem-history:v1'
const limit = 20

export type HistoryTurn =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; level: GuideLevel; replayValue: number; reply?: unknown; stale?: boolean }

export interface HistoryGuide {
  level: GuideLevel
  turns: HistoryTurn[]
}

export type SurfaceHistoryTurn =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; actionLabel?: string; directives?: SurfaceGuideDirectives; mode?: 'live' | 'fallback'; model?: string }

export interface SurfaceHistoryGuide {
  turns: SurfaceHistoryTurn[]
}

export type PolyhedronHistoryEntry = {
  kind?: 'polyhedron'
  id: string
  title: string
  statement: string
  diagramNotes?: string
  sceneDsl: SceneDSL
  savedAt: number
  guide?: HistoryGuide
}

export type SurfaceHistoryEntry = {
  kind: 'surface'
  id: string
  title: string
  statement: string
  diagramNotes?: string
  surfaceDsl: SurfaceDSL
  savedAt: number
  surfaceGuide?: SurfaceHistoryGuide
}

export type ProblemHistoryEntry = PolyhedronHistoryEntry | SurfaceHistoryEntry

function readGuide(input: unknown): HistoryGuide | undefined {
  if (!input || typeof input !== 'object') return
  const { level, turns } = input as Partial<HistoryGuide>
  if (!isLevel(level) || !Array.isArray(turns)) return
  return {
    level,
    turns: turns.slice(-24).flatMap<HistoryTurn>(turn => {
      if (!turn || typeof turn.text !== 'string' || !turn.text.trim() || turn.text.length > 6000) return []
      if (turn.role === 'user') return [{ role: 'user', text: turn.text }]
      if (turn.role === 'assistant' && isLevel(turn.level) && Number.isFinite(turn.replayValue)) {
        return [{ role: 'assistant', text: turn.text, level: turn.level, replayValue: turn.replayValue, reply: turn.reply, stale: turn.stale === true }]
      }
      return []
    }),
  }
}

function readSurfaceGuide(input: unknown): SurfaceHistoryGuide | undefined {
  if (!input || typeof input !== 'object') return
  const { turns } = input as Partial<SurfaceHistoryGuide>
  if (!Array.isArray(turns)) return
  return {
    turns: turns.slice(-24).flatMap<SurfaceHistoryTurn>(turn => {
      if (!turn || typeof turn.text !== 'string' || !turn.text.trim() || turn.text.length > 6000) return []
      if (turn.role === 'user') return [{ role: 'user', text: turn.text }]
      if (turn.role === 'assistant') {
        return [{
          role: 'assistant',
          text: turn.text,
          ...(typeof turn.actionLabel === 'string' ? { actionLabel: turn.actionLabel.slice(0, 60) } : {}),
          ...(turn.directives && typeof turn.directives === 'object' ? { directives: turn.directives } : {}),
          ...(turn.mode === 'live' || turn.mode === 'fallback' ? { mode: turn.mode } : {}),
          ...(typeof turn.model === 'string' ? { model: turn.model.slice(0, 120) } : {}),
        }]
      }
      return []
    }),
  }
}

export function validateHistoryEntry(input: unknown): ProblemHistoryEntry | null {
  try {
    const raw = record(input)
    const { id, title, statement, diagramNotes, savedAt } = raw
    if (typeof id !== 'string' || !id || typeof title !== 'string' || !title.trim() ||
      typeof statement !== 'string' || !cleanMathForMatching(statement) || statement.length > 4000 ||
      typeof savedAt !== 'number' || !Number.isFinite(savedAt) || savedAt < 0 || savedAt > 8.64e15 ||
      (diagramNotes !== undefined && typeof diagramNotes !== 'string')) return null
    const base = { id, title, statement, ...(typeof diagramNotes === 'string' && diagramNotes ? { diagramNotes } : {}), savedAt }
    if (raw.kind === 'surface' || (raw.kind === undefined && raw.surfaceDsl !== undefined && raw.sceneDsl === undefined)) {
      return { ...base, kind: 'surface', surfaceDsl: validateSurfaceDSL(raw.surfaceDsl), surfaceGuide: readSurfaceGuide(raw.surfaceGuide) }
    }
    return { ...base, sceneDsl: validateSceneDSL(raw.sceneDsl), guide: readGuide(raw.guide) }
  } catch {
    return null
  }
}

function historyIdentity(entry: ProblemHistoryEntry) {
  return `${entry.kind === 'surface' ? 'surface' : 'polyhedron'}:${cleanMathForMatching(entry.statement)}`
}

function validatedHistory(input: unknown): ProblemHistoryEntry[] {
  if (!Array.isArray(input)) return []
  const entries = input.map(validateHistoryEntry).filter((entry): entry is ProblemHistoryEntry => entry !== null)
  entries.sort((a, b) => b.savedAt - a.savedAt)
  const seen = new Set<string>(), ids = new Set<string>()
  return entries.filter(entry => {
    const key = historyIdentity(entry)
    if (seen.has(key) || ids.has(entry.id)) return false
    seen.add(key)
    ids.add(entry.id)
    return true
  }).slice(0, limit)
}

export function readProblemHistory(): ProblemHistoryEntry[] {
  try { return validatedHistory(JSON.parse(localStorage.getItem(PROBLEM_HISTORY_KEY) ?? '[]')) }
  catch { return [] }
}

export function writeProblemHistory(entries: readonly ProblemHistoryEntry[]) {
  try { localStorage.setItem(PROBLEM_HISTORY_KEY, JSON.stringify(validatedHistory(entries))) }
  catch { /* Keep history available in memory when storage is unavailable. */ }
}

export function saveProblem(entries: readonly ProblemHistoryEntry[], sceneDsl: SceneDSL, statement: string, diagramNotes?: string) {
  const key = `polyhedron:${cleanMathForMatching(statement)}`
  const match = entries.find(entry => historyIdentity(entry) === key)
  const id = match?.id ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8, '0')).join('')
  const saved = validateHistoryEntry({ id, title: sceneDsl.title, statement, diagramNotes, sceneDsl, savedAt: Date.now() })
  return saved && saved.kind !== 'surface' ? { saved, entries: [saved, ...entries.filter(entry => entry.id !== id)].slice(0, limit) } : null
}

export function saveSurfaceProblem(entries: readonly ProblemHistoryEntry[], surfaceDsl: SurfaceDSL, statement: string, diagramNotes?: string) {
  const key = `surface:${cleanMathForMatching(statement)}`
  const match = entries.find(entry => historyIdentity(entry) === key)
  const id = match?.id ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16).padStart(8, '0')).join('')
  const saved = validateHistoryEntry({ kind: 'surface', id, title: surfaceDsl.title, statement, diagramNotes, surfaceDsl, savedAt: Date.now() })
  return saved && saved.kind === 'surface' ? { saved, entries: [saved, ...entries.filter(entry => entry.id !== id)].slice(0, limit) } : null
}
