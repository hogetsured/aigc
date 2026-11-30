import express from 'express'
import cors from 'cors'
import { join } from 'node:path'
import { normalizeGuideRequest } from '../shared/socratic.ts'
import { normalizeSurfaceGuideRequest } from '../shared/surfaceGuide.ts'
import { GuideService } from './service.ts'
import type { ServerConfig } from './config.ts'
import { normalizeProblemRequest } from '../shared/problemCompiler.ts'
import { createRateLimiter } from './rateLimit.ts'
import { AccessCodeGate } from './guards.ts'
import type { CompileProgressUpdate, CompileStreamEvent } from '../shared/compileProgress.ts'

const requestErrorMessage = '请求暂时无法处理，请重试。'
const dailyBudgetExceededBody = {
  ok: false,
  error: 'daily-budget-exceeded',
  message: '今日 AI 体验额度已达上限，当前可继续使用经典母题与离线功能。',
}

export function createApp(config: ServerConfig, service = new GuideService(config), { heartbeatMs = 15_000 }: { heartbeatMs?: number } = {}) {
  const app = express()
  app.disable('x-powered-by')
  if (config.trustProxy) app.set('trust proxy', 1)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    next()
  })
  const allowedSet = new Set(config.allowedOrigins ?? [])
  app.use(cors((req, callback) => {
    const origin = req.headers.origin
    const host = req.headers.host
    const sameOrigin = Boolean(origin && host && (origin === `http://${host}` || origin === `https://${host}`))
    const loopback = Boolean(origin && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin))
    const allowed = !origin || sameOrigin || loopback || allowedSet.has(origin)
    callback(null, { origin: allowed, methods: ['GET', 'POST'], allowedHeaders: ['Content-Type'] })
  }))
  const lightLimiter = createRateLimiter(config.rateLimitPerMinute ?? 30)
  const heavyLimiter = createRateLimiter(config.heavyRateLimitPerMinute ?? config.rateLimitPerMinute ?? 10)
  const authLimiter = createRateLimiter(10)
  const accessGate = new AccessCodeGate(config.accessCode ?? '', config.accessCookieSecret)
  const requireAccess: express.RequestHandler = (req, res, next) => {
    if (!accessGate.enabled || accessGate.isAuthorized(req.headers.cookie)) {
      next()
      return
    }
    res.status(401).json({
      ok: false,
      supported: false,
      error: 'auth-required',
      message: '请输入访问口令后继续使用 AI 功能。',
    })
  }
  app.use('/api', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })
  app.post('/api/extract-problem', requireAccess, heavyLimiter, express.json({ limit: '8mb' }), async (req, res) => {
    const controller = new AbortController()
    const onClose = () => { if (!res.writableEnded) controller.abort() }
    res.on('close', onClose)
    try {
      const reply = await service.extractProblem(req.body, controller.signal)
      const status = !reply.supported && reply.reason === 'invalid-input' ? 400
        : !reply.supported && reply.reason === 'daily-budget-exceeded' ? 429 : 200
      if (!res.destroyed) res.status(status).json(reply)
    } finally { res.off('close', onClose) }
  })
  app.use(express.json({ limit: '128kb' }))
  app.get('/api/health', async (req, res) => {
    const { status, mode } = await service.health()
    if (!accessGate.enabled) {
      res.json({ status, mode })
      return
    }
    res.json({ status, mode, authRequired: true, authenticated: accessGate.isAuthorized(req.headers.cookie) })
  })
  app.post('/api/auth', authLimiter, (req, res) => {
    if (!accessGate.enabled) {
      res.json({ ok: true })
      return
    }
    const code = req.body && typeof req.body === 'object' && 'code' in req.body && typeof req.body.code === 'string' ? req.body.code : ''
    if (!accessGate.verifyCode(code)) {
      res.status(401).json({ ok: false, error: 'invalid-code', message: '访问口令不正确，请重试。' })
      return
    }
    res.setHeader('Set-Cookie', accessGate.createCookieHeader(Boolean(req.secure || config.trustProxy)))
    res.json({ ok: true })
  })
  type CompileFn = (statement: string, signal?: AbortSignal, diagramNotes?: string, options?: { bypassCache?: boolean; onProgress?: (update: Omit<CompileProgressUpdate, 'elapsedMs'>) => void }) => ReturnType<GuideService['parseProblem']> | ReturnType<GuideService['parseSurface']>
  const compileRoute = (compile: CompileFn): express.RequestHandler => async (req, res) => {
    let request
    try { request = normalizeProblemRequest(req.body) }
    catch (error) { res.status(400).json({ ok: false, message: error instanceof Error ? error.message : '请输入有效题干。' }); return }
    const wantsNdjson = Boolean(req.headers.accept?.includes('application/x-ndjson'))
    const startedAt = Date.now()
    const controller = new AbortController()
    const writeNdjson = (event: CompileStreamEvent) => {
      if (res.destroyed || res.writableEnded) return
      if (!res.headersSent) {
        res.status(200)
          .set('Content-Type', 'application/x-ndjson; charset=utf-8')
          .set('X-Accel-Buffering', 'no')
          .flushHeaders()
      }
      res.write(`${JSON.stringify(event)}\n`)
    }
    const heartbeat = setInterval(() => {
      if (res.destroyed || res.writableEnded) return
      if (wantsNdjson) {
        writeNdjson({ type: 'heartbeat', elapsedMs: Date.now() - startedAt })
        return
      }
      if (!res.headersSent) res.status(200).set('Content-Type', 'application/json; charset=utf-8').flushHeaders()
      res.write(' ')
    }, heartbeatMs).unref()
    const onClose = () => {
      clearInterval(heartbeat)
      if (!res.writableEnded) controller.abort()
    }
    res.on('close', onClose)
    try {
      const reply = await compile(request.statement, controller.signal, request.diagramNotes, {
        ...(request.bypassCache ? { bypassCache: true } : {}),
        ...(wantsNdjson ? { onProgress: update => writeNdjson({ type: 'stage', ...update, elapsedMs: Date.now() - startedAt }) } : {}),
      })
      if (res.destroyed) return
      const { httpStatus, ...body } = reply as typeof reply & { httpStatus?: number }
      if (wantsNdjson) {
        if (!res.headersSent && httpStatus) res.status(httpStatus).json(body)
        else {
          writeNdjson({ type: 'result', data: body })
          res.end()
        }
      } else if (res.headersSent) res.end(JSON.stringify(body))
      else if (httpStatus) res.status(httpStatus).json(body)
      else res.json(body)
    } catch (error) {
      if (res.destroyed) return
      if (!res.headersSent) throw error
      if (wantsNdjson) {
        writeNdjson({ type: 'error', error: 'internal-error', message: requestErrorMessage })
        res.end()
      } else {
        res.end(JSON.stringify({ error: 'internal-error', message: requestErrorMessage }))
      }
    } finally {
      clearInterval(heartbeat)
      res.off('close', onClose)
    }
  }
  app.post('/api/parse-problem', requireAccess, heavyLimiter, compileRoute((...args) => service.parseProblem(...args)))
  app.post('/api/parse-surface', requireAccess, heavyLimiter, compileRoute((...args) => service.parseSurface(...args)))
  app.post('/api/socratic-guide', requireAccess, lightLimiter, async (req, res) => {
    let request
    try { request = normalizeGuideRequest(req.body) }
    catch { res.status(400).json({ error: 'invalid-request', message: '请提供有效的当前母题、参数与提问。' }); return }
    const controller = new AbortController()
    const onClose = () => { if (!res.writableEnded) controller.abort() }
    res.on('close', onClose)
    try {
      const reply = await service.guide(request, controller.signal)
      if (res.destroyed) return
      if (reply.error === 'daily-budget-exceeded') res.status(429).json(dailyBudgetExceededBody)
      else res.json(reply)
    } finally { res.off('close', onClose) }
  })
  app.post('/api/surface-guide', requireAccess, lightLimiter, async (req, res) => {
    let request
    try { request = normalizeSurfaceGuideRequest(req.body) }
    catch (error) {
      res.status(400).json({ error: 'invalid-request', message: error instanceof Error ? error.message : '请提供有效的曲面模型、参数与提问。' })
      return
    }
    const controller = new AbortController()
    const onClose = () => { if (!res.writableEnded) controller.abort() }
    res.on('close', onClose)
    try {
      const reply = await service.guideSurface(request, controller.signal)
      if (res.destroyed) return
      if (reply.error === 'daily-budget-exceeded') res.status(429).json(dailyBudgetExceededBody)
      else res.json(reply)
    } finally { res.off('close', onClose) }
  })
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'unknown-api' }) })
  if (config.production) {
    app.use(express.static(config.distDir, { dotfiles: 'deny' }))
    app.get('/{*path}', (req, res) => {
      if (req.path.split('/').some(part => part.startsWith('.')) || /\.[a-z0-9]+$/i.test(req.path)) { res.sendStatus(404); return }
      res.sendFile(join(config.distDir, 'index.html'))
    })
  }
  const errorHandler: express.ErrorRequestHandler = (error, _req, res, _next) => {
    const status = error?.type === 'entity.too.large' ? 413 : error instanceof SyntaxError ? 400 : 500
    res.status(status).json({ error: status === 500 ? 'internal-error' : 'invalid-request', message: requestErrorMessage })
  }
  app.use(errorHandler)
  return app
}
