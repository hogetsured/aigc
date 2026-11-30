export type CompileStage =
  | 'normalizing'
  | 'compiling_primary'
  | 'repairing'
  | 'escalating_fallback'

export interface CompileProgressUpdate {
  stage: CompileStage
  attempt?: number
  detail: string
  elapsedMs?: number
}

export type CompileStreamEvent<T = unknown> =
  | { type: 'stage'; stage: CompileStage; attempt?: number; detail: string; elapsedMs: number }
  | { type: 'heartbeat'; elapsedMs: number }
  | { type: 'result'; data: T }
  | { type: 'error'; error: string; message: string }
