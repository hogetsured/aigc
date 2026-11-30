import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/** Tracks in-flight AI compilation jobs so bursts do not overload the host or upstream. */
export class CompileConcurrencyGate {
  private active = 0
  private max: number
  constructor(maxConcurrent: number) {
    this.max = Number.isFinite(maxConcurrent) && maxConcurrent > 0 ? Math.floor(maxConcurrent) : 0
  }
  get inFlight(): number { return this.active }
  get limit(): number { return this.max }
  tryAcquire(): boolean {
    if (this.max > 0 && this.active >= this.max) return false
    this.active++
    return true
  }
  release(): void {
    if (this.active > 0) this.active--
  }
}

function shanghaiDateKey(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

/** Caps total daily upstream AI calls (cache hits excluded) with automatic Asia/Shanghai rollover. */
export class DailyBudgetTracker {
  private maxPerDay: number
  private now: () => Date
  private dayKey: string
  private count = 0
  constructor(dailyLimit: number, now: () => Date = () => new Date()) {
    this.maxPerDay = Number.isFinite(dailyLimit) && dailyLimit > 0 ? Math.floor(dailyLimit) : 0
    this.now = now
    this.dayKey = shanghaiDateKey(now())
  }
  private rollover(): void {
    const today = shanghaiDateKey(this.now())
    if (today !== this.dayKey) {
      this.dayKey = today
      this.count = 0
    }
  }
  get limit(): number { return this.maxPerDay }
  get used(): number { this.rollover(); return this.count }
  hasBudget(): boolean {
    this.rollover()
    return this.maxPerDay <= 0 || this.count < this.maxPerDay
  }
  consume(): boolean {
    this.rollover()
    if (this.maxPerDay > 0 && this.count >= this.maxPerDay) return false
    this.count++
    return true
  }
}

const ACCESS_COOKIE_NAME = 'liji_access'

function sha256Buffer(text: string): Buffer {
  return createHash('sha256').update(text, 'utf8').digest()
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (key) out[key] = value
  }
  return out
}

/** Optional passcode gate issuing HMAC-SHA256 signed HttpOnly cookies when ACCESS_CODE is set. */
export class AccessCodeGate {
  private code: string
  private secret: string
  readonly enabled: boolean
  constructor(accessCode: string, secret?: string) {
    this.code = accessCode.trim()
    this.enabled = this.code.length > 0
    this.secret = secret?.trim() || sha256Buffer(`liji-access:${this.code}`).toString('hex')
  }
  verifyCode(candidate: string): boolean {
    if (!this.enabled) return true
    const clean = candidate.trim()
    if (!clean) return false
    return timingSafeEqual(sha256Buffer(clean), sha256Buffer(this.code))
  }
  private sign(expMs: number): string {
    return createHmac('sha256', this.secret).update(String(expMs)).digest('base64url')
  }
  createCookieHeader(secure: boolean, ttlSeconds = 86_400): string {
    const expMs = Date.now() + ttlSeconds * 1000
    const token = `${expMs}.${this.sign(expMs)}`
    return `${ACCESS_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttlSeconds}${secure ? '; Secure' : ''}`
  }
  isAuthorized(cookieHeader: string | undefined): boolean {
    if (!this.enabled) return true
    const token = parseCookies(cookieHeader)[ACCESS_COOKIE_NAME]
    if (!token) return false
    const dot = token.indexOf('.')
    if (dot <= 0) return false
    const expMs = Number(token.slice(0, dot))
    const sig = token.slice(dot + 1)
    if (!Number.isFinite(expMs) || expMs <= Date.now() || !sig) return false
    const expected = this.sign(expMs)
    const a = Buffer.from(sig, 'utf8')
    const b = Buffer.from(expected, 'utf8')
    return a.length === b.length && timingSafeEqual(a, b)
  }
}
