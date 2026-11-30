export function interpolateParameter(from: number, to: number, elapsedMs: number, durationMs: number, min: number, max: number) {
  const progress = durationMs <= 0 ? 1 : Math.min(1, Math.max(0, elapsedMs / durationMs))
  const value = progress === 1 ? to : from + (to - from) * (1 - (1 - progress) ** 4)
  return { value: Math.min(max, Math.max(min, value)), complete: progress === 1 }
}
