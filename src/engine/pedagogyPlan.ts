/** Optional teaching context; malformed hints never invalidate a geometric model. */
export interface SubQuestionScope {
  index: number
  localConditions?: string[]
  independentGeometry?: boolean
  modeled?: boolean
}

export interface PedagogyPlan {
  sharedStem?: string
  subQuestions?: string[]
  subQuestionScopes?: SubQuestionScope[]
  givenFacts?: string[]
  axisStrategy?: string
  commonPitfalls?: string[]
  teachingPoints?: [string, string, string]
}

const subQuestionMarker = /(?<![=√/^][\t ]*)(?<![A-Za-z])[（(](?:\d+|[ⅠⅡⅢⅣⅤⅥⅦⅧIV]+)[）)]|[①②③④⑤⑥⑦⑧]|^[\t ]*\d+[.)、。](?!\d)/gm
export const questionVerb = /求证|证明|求|计算|探究|观察/
export const stripSubQuestionMarker = (text: string) => text.trim().replace(new RegExp('^(?:' + subQuestionMarker.source + ')\\s*'), '')

export function splitNumberedProblem(statement: string) {
  const all = [...statement.matchAll(subQuestionMarker)]
  const circled = (marker: RegExpMatchArray) => /^[①②③④⑤⑥⑦⑧]$/.test(marker[0])
  const numbered = all.filter(marker => !circled(marker))
  const conditionOptions = /从[^。；\n]*(?:选择[^。；\n]*条件|下列[^。；\n]*条件|条件[^。；\n]*选择)/.test(statement)
  let markers = all.filter(marker => !circled(marker)
    || !/条件[\t ]*$/.test(statement.slice(0, marker.index)) && !(numbered.length && conditionOptions))
  // Parenthesized outer questions may contain indented 1./2. substeps.
  const parenthesized = numbered.filter(marker => /^[（(]/.test(marker[0]))
  if (parenthesized.length >= 2) markers = markers.filter(marker => /^[（(]/.test(marker[0]))
  else if (numbered.length) {
    const lineMarkers = numbered.filter(marker => /^\s*\d/.test(marker[0]))
    const indentation = (marker: RegExpMatchArray) => marker[0].match(/^[\t ]*/)?.[0].replaceAll('\t', '    ').length ?? 0
    const minimum = Math.min(...lineMarkers.map(indentation))
    markers = markers.filter(marker => !lineMarkers.includes(marker) || indentation(marker) === minimum)
  }
  // Normalization can turn nested 1./2. into (1)/(2); a reset stays in its parent.
  let last = 0
  markers = markers.filter(marker => {
    const ordinal = marker[0].match(/\d+/)?.[0]
    if (!ordinal) return true
    const value = Number(ordinal)
    if (value <= last) return false
    last = value
    return true
  })
  if (!markers.length) return
  return {
    sharedStem: statement.slice(0, markers[0].index).trim(),
    subQuestions: markers.map((marker, index) => statement.slice(marker.index, markers[index + 1]?.index).trim()),
  }
}

export function readSubQuestionConditions(task: string) {
  const body = stripSubQuestionMarker(task)
  const start = body.search(questionVerb)
  const prefix = start < 0 ? body : body.slice(0, start)
  const pattern = /当[^。；;]*?时|在[^。；;]*?条件下|(?:若|如果)[^，,。；;则]+/g
  const clauses = [...prefix.matchAll(pattern)].map(match => match[0])
  const trim = (text: string) => text.replace(/^[，,。；;：:\s]+|[，,。；;：:\s]+$/g, '')
  const remainder = trim(prefix.replace(pattern, ''))
  if (remainder && remainder !== '则') clauses.splice(0, clauses.length, trim(prefix))
  if (start >= 0) clauses.push(...[...body.slice(start).matchAll(pattern)].map(match => match[0]))
  return clauses
}

export function readProblemPlan(statement: string): Pick<PedagogyPlan, 'sharedStem' | 'subQuestions' | 'subQuestionScopes' | 'givenFacts'> {
  const numbered = splitNumberedProblem(statement)
  const start = statement.search(questionVerb)
  const givens = numbered?.sharedStem ?? (start < 0 ? statement : statement.slice(0, start)).trim()
  const tasks = numbered?.subQuestions ?? (start < 0 ? [] : statement.slice(start).split(/[。；;]/).filter(clause => questionVerb.test(clause)))
  const subQuestions = tasks.slice(0, 8).map(task => task.trim())
  const scopes = numbered && subQuestions.map((task, index) => ({ index, localConditions: readSubQuestionConditions(task) }))
  const geometric = scopes ? scopes.filter(scope => scope.localConditions.some(clause => /(?:当.+时|若|如果|在.+条件下)/.test(clause)
    && /[⊥∥=]|\\(?:perp|bot|parallel)|垂直|平行|二面角|线面角|夹角|距离|长度|动点|运动|翻折|折起/.test(clause))) : []
  const distinct = new Set(geometric.map(scope => scope.localConditions.map(clause => clause.trim()
    .replace(/^(?:当|若|如果|在)|(?:的?条件下|时)$/g, '').replace(/\s/g, '')).join('，'))).size > 1
  const oneSidedCondition = Boolean(scopes && scopes.length >= 2 && geometric.length === 1)
  return { subQuestions, ...(numbered ? { sharedStem: givens.slice(0, 2000) } : {}),
    ...(scopes ? { subQuestionScopes: scopes.map(scope => ({
      index: scope.index,
      ...(scope.localConditions.length ? { localConditions: scope.localConditions } : {}),
      ...((distinct && geometric.includes(scope)) || (oneSidedCondition && (scope.index === 0 || geometric.includes(scope)))
        ? { independentGeometry: true } : {}),
    })) } : {}),
    givenFacts: givens.split(/[。；;\n]+/).map(fact => fact.trim()).filter(Boolean).slice(0, 6).map(fact => fact.slice(0, 240)) }
}
export function validatePedagogyPlan(input: unknown): PedagogyPlan | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  const raw = input as Record<string, unknown>, plan: PedagogyPlan = {}
  const list = (value: unknown, count: number, length: number) => Array.isArray(value)
    ? value.filter((s): s is string => typeof s === 'string' && Boolean(s.trim())).slice(0, count).map(s => s.trim().slice(0, length)) : undefined
  const subQuestions = list(raw.subQuestions, 8, 4000)
  const givenFacts = list(raw.givenFacts, 6, 240)
  const commonPitfalls = list(raw.commonPitfalls, 3, 240)
  if (subQuestions) plan.subQuestions = subQuestions
  if (typeof raw.sharedStem === 'string' && raw.sharedStem.trim()) plan.sharedStem = raw.sharedStem.trim().slice(0, 2000)
  if (subQuestions?.length && Array.isArray(raw.subQuestionScopes)) {
    const scopes = new Map<number, SubQuestionScope>()
    for (const value of raw.subQuestionScopes) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const { index, localConditions, independentGeometry, modeled } = value as Record<string, unknown>
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= subQuestions.length || scopes.has(index)) continue
      const conditions = list(localConditions, 8, 500)
      scopes.set(index, {
        index,
        ...(conditions?.length ? { localConditions: conditions } : {}),
        ...(typeof independentGeometry === 'boolean' ? { independentGeometry } : {}),
        ...(typeof modeled === 'boolean' ? { modeled } : {}),
      })
    }
    if (scopes.size) {
      const entries = [...scopes.values()].sort((a, b) => a.index - b.index)
      const ambiguous = entries.filter(scope => scope.modeled).length > 1
      plan.subQuestionScopes = entries.map(scope => ambiguous && scope.modeled ? { ...scope, modeled: false } : scope)
    }
  }
  if (givenFacts) plan.givenFacts = givenFacts
  if (commonPitfalls) plan.commonPitfalls = commonPitfalls
  const teachingPoints = list(raw.teachingPoints, 3, 180)
  if (Array.isArray(raw.teachingPoints) && raw.teachingPoints.length === 3 && teachingPoints?.length === 3) {
    plan.teachingPoints = [teachingPoints[0], teachingPoints[1], teachingPoints[2]]
  }
  if (typeof raw.axisStrategy === 'string' && raw.axisStrategy.trim()) plan.axisStrategy = raw.axisStrategy.trim().slice(0, 500)
  return Object.keys(plan).length ? plan : undefined
}
