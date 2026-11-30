import type { RequestHandler } from 'express'

interface Bucket { count: number; resetAt: number }

export function createRateLimiter(maxPerMinute: number, windowMs = 60_000): RequestHandler {
  if (!Number.isFinite(maxPerMinute) || maxPerMinute <= 0) return (_req, _res, next) => next()
  const buckets = new Map<string, Bucket>()
  return (req, res, next) => {
    const now = Date.now()
    if (buckets.size > 5000) {
      for (const [key, entry] of buckets) if (entry.resetAt <= now) buckets.delete(key)
    }
    const key = req.ip || req.socket.remoteAddress || 'unknown'
    const current = buckets.get(key)
    if (!current || current.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs })
      next()
      return
    }
    if (current.count >= maxPerMinute) {
      const retryAfter = Math.max(1, Math.ceil((current.resetAt - now) / 1000))
      res.setHeader('Retry-After', String(retryAfter))
      res.status(429).json({
        ok: false,
        supported: false,
        error: 'rate-limited',
        message: '当前请求过于频繁，请稍候 1 分钟再试。',
      })
      return
    }
    current.count++
    next()
  }
}
