import type { GuideLevel } from './presets.ts'

export interface GuideState { level: GuideLevel; followups: number }
export type GuideAction = 'next' | 'vector' | 'reset'
export interface GuideTransition { state: GuideState; appendLevels: GuideLevel[]; replay?: GuideLevel }
/** A pure progression state machine, shared by UI and tests. Vector mode fills missing levels. */
export function advanceGuide(state: GuideState, action: GuideAction): GuideTransition {
  if (action === 'reset') return { state: { level: 1, followups: 0 }, appendLevels: [1] }
  const target: GuideLevel = action === 'vector' ? 3 : Math.min(3, state.level + 1) as GuideLevel
  const appendLevels = ([1, 2, 3] as GuideLevel[]).filter(level => level > state.level && level <= target)
  return { state: { level: target, followups: appendLevels.length ? state.followups : state.followups + 1 }, appendLevels, ...(appendLevels.length ? {} : { replay: target }) }
}
