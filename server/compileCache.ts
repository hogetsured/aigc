import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export interface CompileCacheKeyParts {
  domain: 'polyhedron' | 'surface'
  normalizedStatement: string
  diagramNotes: string
  primaryModel: string
  fallbackModel: string
  promptHash: string
}

export function hashPrompt(prompt: string): string {
  return createHash('sha256').update(prompt, 'utf8').digest('hex')
}

export function buildCompileCacheKey(parts: CompileCacheKeyParts): string {
  return createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex')
}

/** Bounded LRU cache with optional atomic JSON persistence on disk. */
export class CompileCache<T> {
  private entries = new Map<string, T>()
  private filePath?: string
  private maxEntries: number
  private loaded = false
  private loadPromise: Promise<void> | null = null
  private writeQueue: Promise<void> = Promise.resolve()

  constructor({ filePath, maxEntries = 200 }: { filePath?: string; maxEntries?: number } = {}) {
    this.filePath = filePath?.trim() || undefined
    this.maxEntries = Number.isFinite(maxEntries) && maxEntries > 0 ? Math.floor(maxEntries) : 200
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        if (!this.filePath) { this.loaded = true; return }
        try {
          const parsed: unknown = JSON.parse(await readFile(this.filePath, 'utf8'))
          if (Array.isArray(parsed)) {
            for (const pair of parsed.slice(-this.maxEntries)) {
              if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string') {
                this.entries.set(pair[0], pair[1] as T)
              }
            }
          }
        } catch {
          /* Missing or corrupt cache file degrades safely to empty cache. */
        }
        this.loaded = true
      })()
    }
    await this.loadPromise
  }

  async get(key: string): Promise<T | undefined> {
    await this.ensureLoaded()
    if (!this.entries.has(key)) return undefined
    const value = this.entries.get(key) as T
    this.entries.delete(key)
    this.entries.set(key, value)
    return structuredClone(value)
  }

  async set(key: string, value: T): Promise<void> {
    await this.ensureLoaded()
    if (this.entries.has(key)) this.entries.delete(key)
    this.entries.set(key, structuredClone(value))
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
    if (!this.filePath) return
    const target = this.filePath
    const snapshot = [...this.entries.entries()]
    const task = this.writeQueue.then(async () => {
      await mkdir(dirname(target), { recursive: true })
      await writeFile(`${target}.tmp`, `${JSON.stringify(snapshot)}\n`, { mode: 0o600 })
      await rename(`${target}.tmp`, target)
    }).catch(() => undefined)
    this.writeQueue = task
    await task
  }
}
