import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

function parseAuditEntries(text) {
  const trimmed = text.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed)
    return Array.isArray(parsed) ? parsed : []
  }
  const entries = []
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim()
    if (!clean) continue
    try {
      const parsed = JSON.parse(clean)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) entries.push(parsed)
    } catch { /* Ignore trailing incomplete line. */ }
  }
  return entries
}

function percentile(sorted, ratio) {
  if (!sorted.length) return null
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * ratio) - 1))
  return sorted[index]
}

function pct(num, den) {
  if (!den) return '-'
  return `${((num / den) * 100).toFixed(1)}%`
}

function fmtMs(value) {
  return value === null ? '-' : `${Math.round(value)} ms`
}

async function readEntriesFrom(path) {
  try {
    return { path, entries: parseAuditEntries(await readFile(path, 'utf8')), missing: false }
  } catch (error) {
    if (error && error.code === 'ENOENT') return { path, entries: [], missing: true }
    throw error
  }
}

async function main() {
  const args = process.argv.slice(2)
  const includeLegacy = args.includes('--include-legacy')
  const fileArgs = args.filter(arg => arg !== '--include-legacy')
  const targets = []
  if (fileArgs.length) {
    for (const file of fileArgs) targets.push(resolve(file))
  } else {
    const jsonl = resolve('server/aigc_audit_log.jsonl')
    const legacy = resolve('server/aigc_audit_log.json')
    targets.push(jsonl)
    if (includeLegacy) targets.push(legacy)
    else {
      const probe = await readEntriesFrom(jsonl)
      if (probe.missing) targets.push(legacy)
    }
  }

  const uniqueTargets = [...new Set(targets)]
  const allEntries = []
  const loadedFiles = []
  for (const target of uniqueTargets) {
    const { entries, missing } = await readEntriesFrom(target)
    if (!missing) loadedFiles.push(`${target} (${entries.length})`)
    allEntries.push(...entries)
  }

  if (!allEntries.length) {
    console.log('No audit log entries found.')
    if (loadedFiles.length) console.log(`Checked: ${loadedFiles.join(', ')}`)
    return
  }

  const byTool = new Map()
  const errorKinds = new Map()
  let totalErrorAttempts = 0

  for (const entry of allEntries) {
    const tool = entry.toolName || 'unknown'
    let group = byTool.get(tool)
    if (!group) {
      group = { requests: new Map(), attempts: 0, durations: [] }
      byTool.set(tool, group)
    }
    group.attempts++
    if (typeof entry.durationMs === 'number' && Number.isFinite(entry.durationMs) && entry.cacheHit !== true) {
      group.durations.push(entry.durationMs)
    }
    if (entry.validationErrorKind) {
      errorKinds.set(entry.validationErrorKind, (errorKinds.get(entry.validationErrorKind) ?? 0) + 1)
      totalErrorAttempts++
    }
    const reqId = entry.requestId || `anon-${group.attempts}`
    let req = group.requests.get(reqId)
    if (!req) {
      req = { success: false, cacheHit: false, escalated: false, representative: false }
      group.requests.set(reqId, req)
    }
    if (entry.outcome === 'success' || entry.outcome === 'cache-hit') req.success = true
    if (entry.cacheHit === true || entry.outcome === 'cache-hit') req.cacheHit = true
    if (entry.escalated === true) req.escalated = true
    if (entry.representative === true) req.representative = true
  }

  console.log(`# 审计日志统计汇总\n`)
  console.log(`数据源：${loadedFiles.join('，') || '无'}（共 ${allEntries.length} 条尝试记录）\n`)
  console.log('| 工具接口 | 请求数 | 成功率 | 缓存命中率 | 升级备用率 | 代表性构型占比 | P50 耗时 | P90 耗时 | Max 耗时 |')
  console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|')
  for (const [tool, group] of [...byTool.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const reqs = [...group.requests.values()]
    const n = reqs.length
    const success = reqs.filter(r => r.success).length
    const cacheHits = reqs.filter(r => r.cacheHit).length
    const escalated = reqs.filter(r => r.escalated).length
    const rep = reqs.filter(r => r.representative).length
    const sorted = [...group.durations].sort((a, b) => a - b)
    const p50 = percentile(sorted, 0.5)
    const p90 = percentile(sorted, 0.9)
    const max = sorted.length ? sorted[sorted.length - 1] : null
    console.log(`| \`${tool}\` | ${n} | ${pct(success, n)} | ${pct(cacheHits, n)} | ${pct(escalated, n)} | ${pct(rep, success || n)} | ${fmtMs(p50)} | ${fmtMs(p90)} | ${fmtMs(max)} |`)
  }

  console.log('\n## 校验/响应失败原因分布\n')
  if (!totalErrorAttempts) {
    console.log('暂无带 `validationErrorKind` 标记的失败记录。')
  } else {
    console.log('| 失败类别 (`validationErrorKind`) | 次数 | 占比 |')
    console.log('|---|---:|---:|')
    for (const [kind, count] of [...errorKinds.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`| \`${kind}\` | ${count} | ${pct(count, totalErrorAttempts)} |`)
    }
  }
}

await main()
