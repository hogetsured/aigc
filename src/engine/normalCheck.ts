import { normalizeStudentBoundExpr } from '../../shared/surfaceBoundsCheck.ts'
import { compileSurfaceExpr } from '../../shared/surfaceMath.ts'
import { cross, dot, norm, sub, vec } from './geometryEngine.ts'
import type { Vec3 } from './geometryEngine.ts'
import type { SceneModel } from './scenes.ts'

export interface PlaneEdgeCheck {
  label: string
  vector: Vec3
  angleDeg: number
  dotValue: number
}

export interface CheckablePlane {
  id: 'plane1' | 'plane2' | 'section'
  label: string
  centroid: Vec3
  unitNormal: Vec3
  edges: [{ label: string; vector: Vec3 }, { label: string; vector: Vec3 }]
}

export interface StudentNormalOverlay {
  planeId: 'plane1' | 'plane2' | 'section'
  centroid: Vec3
  unitDirection: Vec3
  matched: boolean
  tiltDeg: number
  label: string
}

export type NormalCheckResult =
  | { status: 'invalid'; error: string }
  | {
      status: 'match' | 'mismatch'
      vector: Vec3
      unitDirection: Vec3
      tiltDeg: number
      edgeChecks: [PlaneEdgeCheck, PlaneEdgeCheck]
      signFlipHint: boolean
      diagnostics: string[]
      overlay: StudentNormalOverlay
    }

function pickTwoIndependentEdges(
  points: readonly Vec3[],
  names?: readonly string[],
): [{ label: string; vector: Vec3 }, { label: string; vector: Vec3 }] | null {
  if (points.length < 3) return null
  const p0 = points[0]
  let idx1 = -1
  let e1 = vec()
  for (let i = 1; i < points.length; i++) {
    const d = sub(points[i], p0)
    if (norm(d) > 1e-6) {
      idx1 = i
      e1 = d
      break
    }
  }
  if (idx1 === -1) return null

  let idx2 = -1
  let e2 = vec()
  let bestArea = 0
  for (let j = 1; j < points.length; j++) {
    if (j === idx1) continue
    const d = sub(points[j], p0)
    const area = norm(cross(e1, d))
    if (area > bestArea) {
      bestArea = area
      idx2 = j
      e2 = d
    }
  }
  if (idx2 === -1 || bestArea <= 1e-6) return null

  const named = names && names.length === points.length
  return [
    { label: named ? `棱 ${names[0]}${names[idx1]}` : '面内边 1', vector: e1 },
    { label: named ? `棱 ${names[0]}${names[idx2]}` : '面内边 2', vector: e2 },
  ]
}

export function extractCheckablePlanes(model: SceneModel): CheckablePlane[] {
  const result: CheckablePlane[] = []
  if (model.custom) {
    for (const key of ['plane1', 'plane2'] as const) {
      const plane = model.custom[key]
      if (!plane || plane.points.length < 3) continue
      const targetNames = model.customTargets?.[key]?.points
      const edges = targetNames && targetNames.length >= 3 && targetNames.every(n => Object.hasOwn(model.points, n))
        ? pickTwoIndependentEdges(targetNames.map(n => model.points[n]), targetNames)
        : pickTwoIndependentEdges(plane.points)
      if (!edges) continue
      result.push({
        id: key,
        label: plane.label,
        centroid: plane.centroid,
        unitNormal: plane.unitNormal,
        edges,
      })
    }
    return result
  }

  if (model.section && model.section.kind === 'polygon' && model.section.vertices.length >= 3) {
    const nLen = norm(model.section.plane.normal)
    if (nLen <= 1e-8) return result
    const n = model.section.plane.normal
    const unitNormal = vec(n.x / nLen, n.y / nLen, n.z / nLen)
    const edges = pickTwoIndependentEdges(model.section.vertices.map(v => v.point))
    if (!edges) return result
    result.push({
      id: 'section',
      label: `当前截面 (${model.section.shape})`,
      centroid: model.section.centroid,
      unitNormal,
      edges,
    })
  }
  return result
}

function parseComponent(raw: string, axisLabel: string): number {
  const expr = normalizeStudentBoundExpr(raw)
  if (!expr) throw new Error(`请填写法向量的 ${axisLabel} 分量。`)
  const value = compileSurfaceExpr(expr, [])()
  if (!Number.isFinite(value)) throw new Error(`法向量的 ${axisLabel} 分量须为有限实数。`)
  return value
}

export function evaluateStudentNormal(
  plane: CheckablePlane,
  rawComponents: readonly [string, string, string],
): NormalCheckResult {
  let vector: Vec3
  try {
    vector = vec(
      parseComponent(rawComponents[0], 'x'),
      parseComponent(rawComponents[1], 'y'),
      parseComponent(rawComponents[2], 'z'),
    )
  } catch (error) {
    return {
      status: 'invalid',
      error: error instanceof Error ? error.message : '法向量分量格式无效。',
    }
  }

  const length = norm(vector)
  if (length < 1e-8) {
    return { status: 'invalid', error: '法向量不能为零向量 (0, 0, 0)。' }
  }

  const unitDirection = vec(vector.x / length, vector.y / length, vector.z / length)
  const cosAlign = Math.min(1, Math.abs(dot(unitDirection, plane.unitNormal)))
  const tiltDeg = Math.acos(cosAlign) * 180 / Math.PI

  const edgeChecks = plane.edges.map((edge): PlaneEdgeCheck => {
    const eLen = norm(edge.vector)
    const cosEdge = Math.max(-1, Math.min(1, dot(unitDirection, edge.vector) / Math.max(1e-12, eLen)))
    return {
      label: edge.label,
      vector: edge.vector,
      angleDeg: Math.acos(cosEdge) * 180 / Math.PI,
      dotValue: dot(vector, edge.vector),
    }
  }) as [PlaneEdgeCheck, PlaneEdgeCheck]

  const matched = tiltDeg <= 0.5
  let signFlipHint = false
  if (!matched) {
    const candidates: Vec3[] = [
      vec(-unitDirection.x, unitDirection.y, unitDirection.z),
      vec(unitDirection.x, -unitDirection.y, unitDirection.z),
      vec(unitDirection.x, unitDirection.y, -unitDirection.z),
    ]
    signFlipHint = candidates.some(cand => {
      const deg = Math.acos(Math.min(1, Math.abs(dot(cand, plane.unitNormal)))) * 180 / Math.PI
      return deg <= 0.5
    })
  }

  const diagnostics: string[] = []
  if (matched) {
    diagnostics.push('所填向量与目标平面内两条不共线边均垂直（90.0°），法向量方向正确！')
  } else {
    diagnostics.push(`与真实法方向偏差约 ${tiltDeg.toFixed(1)}°（图中红色箭头为你的向量，未垂直于目标面）。`)
    for (const check of edgeChecks) {
      if (Math.abs(check.angleDeg - 90) > 0.6) {
        diagnostics.push(`与${check.label}夹角为 ${check.angleDeg.toFixed(1)}°（点积 ≈ ${check.dotValue.toFixed(2)} ≠ 0）。`)
      }
    }
    if (signFlipHint) {
      diagnostics.push('提示：仅有一个分量的正负号算反了，请重点检查各分量符号。')
    }
  }

  return {
    status: matched ? 'match' : 'mismatch',
    vector,
    unitDirection,
    tiltDeg,
    edgeChecks,
    signFlipHint,
    diagnostics,
    overlay: {
      planeId: plane.id,
      centroid: plane.centroid,
      unitDirection,
      matched,
      tiltDeg,
      label: matched ? '你的 n ✓' : `你的 n (偏${tiltDeg.toFixed(1)}°)`,
    },
  }
}
