import { validateSurfaceDSL, solveIntegralRegion } from './surfaceCompiler.ts'
import type { IntegralRegionDSL } from './surfaceCompiler.ts'
import { compileSurfaceExpr } from './surfaceMath.ts'

export interface StudentBoundsInput {
  coord: 'cartesian' | 'cartesian_y' | 'polar'
  outerMin: string
  outerMax: string
  innerMin: string
  innerMax: string
  zLow: string
  zHigh: string
}

export type BoundsCheckResult =
  | { status: 'invalid'; error: string; hint?: string }
  | {
      status: 'match' | 'mismatch'
      studentDsl: IntegralRegionDSL
      studentVolume: number
      targetVolume: number
      studentArea: number
      targetArea: number
      extraRatio: number
      missingRatio: number
      projExtraRatio: number
      projMissingRatio: number
      diagnostics: string[]
    }

const projectionPlanes = { x: ['y', 'z'], y: ['x', 'z'], z: ['x', 'y'] } as const
const tau = 2 * Math.PI

export function normalizeStudentBoundExpr(raw: string): string {
  return raw
    .trim()
    .replaceAll('（', '(')
    .replaceAll('）', ')')
    .replaceAll('，', ',')
    .replaceAll('−', '-')
    .replaceAll('–', '-')
    .replaceAll('－', '-')
    .replaceAll('×', '*')
    .replaceAll('·', '*')
    .replaceAll('÷', '/')
    .replaceAll('²', '^2')
    .replaceAll('³', '^3')
    .replaceAll('√(', 'sqrt(')
    .replace(/√([0-9]+(?:\.[0-9]+)?|[a-zA-Zθπ])/g, 'sqrt($1)')
    .replace(/(?<![a-zA-Z_])(sin|cos|tan)\s*(θ|theta|π|pi|[xyzr])(?![a-zA-Z_0-9])/g, '$1($2)')
    .replaceAll('θ', 'theta')
    .replaceAll('π', 'pi')
}

function parseConstant(raw: string, label: string): number {
  const expr = normalizeStudentBoundExpr(raw)
  if (!expr) throw new Error(`请输入${label}。`)
  const compiled = compileSurfaceExpr(expr, [])
  const value = compiled()
  if (!Number.isFinite(value)) throw new Error(`${label}须为有限实数。`)
  return value
}

function compileBoundSafe(raw: string, vars: readonly string[], label: string) {
  const expr = normalizeStudentBoundExpr(raw)
  if (!expr) throw new Error(`请输入${label}。`)
  return { expr, fn: compileSurfaceExpr(expr, vars) }
}

function compileMembership(dsl: IntegralRegionDSL) {
  const axis = dsl.axis ?? 'z'
  const [p1, p2] = projectionPlanes[axis]
  const d = dsl.domain
  const polar = d.coord === 'polar'
  const reversed = d.coord === 'cartesian_y'
  const outerVar = polar ? 'theta' : reversed ? p2 : p1
  const lowV = compileSurfaceExpr(polar ? d.rMinExpr : reversed ? d.xMinExpr : d.yMinExpr, [outerVar])
  const highV = compileSurfaceExpr(polar ? d.rMaxExpr : reversed ? d.xMaxExpr : d.yMaxExpr, [outerVar])
  const heightVars = polar ? ['r', 'theta', p1, p2] : [p1, p2]
  const lowZ = compileSurfaceExpr(dsl.zLowExpr, heightVars)
  const highZ = compileSurfaceExpr(dsl.zHighExpr, heightVars)

  return (px: number, py: number): [number, number] | null => {
    if (d.coord === 'polar') {
      const r = Math.hypot(px, py)
      const base = Math.atan2(py, px)
      for (let k = -2; k <= 2; k++) {
        const theta = base + tau * k
        if (theta < d.thetaMin - 1e-9 || theta > d.thetaMax + 1e-9) continue
        const rLo = Math.max(0, lowV({ theta }))
        const rHi = highV({ theta })
        if (!Number.isFinite(rLo) || !Number.isFinite(rHi) || rHi < rLo - 1e-9) continue
        if (r >= rLo - 1e-9 && r <= rHi + 1e-9) {
          const zLo = lowZ({ [p1]: px, [p2]: py, r, theta })
          const zHi = highZ({ [p1]: px, [p2]: py, r, theta })
          if (!Number.isFinite(zLo) || !Number.isFinite(zHi)) return null
          return [zLo, Math.max(zLo, zHi)]
        }
      }
      return null
    }
    if (d.coord === 'cartesian') {
      if (px < d.xMin - 1e-9 || px > d.xMax + 1e-9) return null
      const vLo = lowV({ [p1]: px }), vHi = highV({ [p1]: px })
      if (!Number.isFinite(vLo) || !Number.isFinite(vHi) || py < vLo - 1e-9 || py > vHi + 1e-9) return null
    } else {
      if (py < d.yMin - 1e-9 || py > d.yMax + 1e-9) return null
      const vLo = lowV({ [p2]: py }), vHi = highV({ [p2]: py })
      if (!Number.isFinite(vLo) || !Number.isFinite(vHi) || px < vLo - 1e-9 || px > vHi + 1e-9) return null
    }
    const zLo = lowZ({ [p1]: px, [p2]: py })
    const zHi = highZ({ [p1]: px, [p2]: py })
    if (!Number.isFinite(zLo) || !Number.isFinite(zHi)) return null
    return [zLo, Math.max(zLo, zHi)]
  }
}

function worldPlaneBox(bounds: { min: readonly [number, number, number]; max: readonly [number, number, number] }, axis: 'x' | 'y' | 'z'): [number, number, number, number] {
  if (axis === 'x') return [bounds.min[1], bounds.max[1], bounds.min[2], bounds.max[2]]
  if (axis === 'y') return [bounds.min[0], bounds.max[0], bounds.min[2], bounds.max[2]]
  return [bounds.min[0], bounds.max[0], bounds.min[1], bounds.max[1]]
}

export function evaluateStudentBounds(targetDsl: IntegralRegionDSL, input: StudentBoundsInput): BoundsCheckResult {
  const axis = targetDsl.axis ?? 'z'
  const [p1, p2] = projectionPlanes[axis]
  try {
    const outerVarLabel = input.coord === 'polar' ? 'θ' : input.coord === 'cartesian_y' ? p2 : p1
    const innerVarLabel = input.coord === 'polar' ? 'r' : input.coord === 'cartesian_y' ? p1 : p2
    const outerMin = parseConstant(input.outerMin, `${outerVarLabel} 下限`)
    const outerMax = parseConstant(input.outerMax, `${outerVarLabel} 上限`)
    if (outerMax <= outerMin) throw new Error(`${outerVarLabel} 上限须大于下限。`)

    const outerScopeVar = input.coord === 'polar' ? 'theta' : outerVarLabel
    const innerMin = compileBoundSafe(input.innerMin, [outerScopeVar], `${innerVarLabel} 下限`).expr
    const innerMax = compileBoundSafe(input.innerMax, [outerScopeVar], `${innerVarLabel} 上限`).expr
    const zVars = input.coord === 'polar' ? ['r', 'theta', p1, p2] : [p1, p2]
    const zLowExpr = compileBoundSafe(input.zLow, zVars, `${axis} 下限`).expr
    const zHighExpr = compileBoundSafe(input.zHigh, zVars, `${axis} 上限`).expr

    const domain = input.coord === 'polar'
      ? { coord: 'polar' as const, thetaMin: outerMin, thetaMax: outerMax, rMinExpr: innerMin, rMaxExpr: innerMax }
      : input.coord === 'cartesian_y'
        ? { coord: 'cartesian_y' as const, yMin: outerMin, yMax: outerMax, xMinExpr: innerMin, xMaxExpr: innerMax }
        : { coord: 'cartesian' as const, xMin: outerMin, xMax: outerMax, yMinExpr: innerMin, yMaxExpr: innerMax }

    const candidate: IntegralRegionDSL = validateSurfaceDSL({
      version: 1,
      kind: 'integral_region',
      ...(targetDsl.axis ? { axis: targetDsl.axis } : {}),
      domain,
      zLowExpr,
      zHighExpr,
      ...(targetDsl.integrandExpr !== undefined ? { integrandExpr: targetDsl.integrandExpr } : {}),
      integralKind: targetDsl.integralKind,
      defaultDemoMode: 'ray',
      domainLabel: '学生自测投影域',
      zBoundsLabel: `${zLowExpr} \\le ${axis} \\le ${zHighExpr}`,
      parameter: targetDsl.parameter,
      title: targetDsl.title,
      statement: targetDsl.statement,
      formula: targetDsl.formula,
      guidance: targetDsl.guidance,
    }) as IntegralRegionDSL

    const studentSolved = solveIntegralRegion(candidate, 0.5, 'ray')
    const targetSolved = solveIntegralRegion(targetDsl, 0.5, 'ray')
    const targetContains = compileMembership(targetDsl)
    const studentContains = compileMembership(candidate)

    const [tMin1, tMax1, tMin2, tMax2] = worldPlaneBox(targetSolved.bounds, axis)
    const [sMin1, sMax1, sMin2, sMax2] = worldPlaneBox(studentSolved.bounds, axis)
    const min1 = Math.min(tMin1, sMin1), max1 = Math.max(tMax1, sMax1)
    const min2 = Math.min(tMin2, sMin2), max2 = Math.max(tMax2, sMax2)

    const gridN = 48
    const d1 = (max1 - min1) / gridN
    const d2 = (max2 - min2) / gridN
    const dA = d1 * d2
    let extraVol = 0, missingVol = 0, projExtra = 0, projMissing = 0

    for (let i = 0; i < gridN; i++) {
      const x = min1 + (i + 0.5) * d1
      for (let j = 0; j < gridN; j++) {
        const y = min2 + (j + 0.5) * d2
        const tZ = targetContains(x, y)
        const sZ = studentContains(x, y)
        if (sZ && !tZ) projExtra += dA
        if (tZ && !sZ) projMissing += dA
        const tLen = tZ ? Math.max(0, tZ[1] - tZ[0]) : 0
        const sLen = sZ ? Math.max(0, sZ[1] - sZ[0]) : 0
        const overlapLen = tZ && sZ ? Math.max(0, Math.min(tZ[1], sZ[1]) - Math.max(tZ[0], sZ[0])) : 0
        extraVol += Math.max(0, sLen - overlapLen) * dA
        missingVol += Math.max(0, tLen - overlapLen) * dA
      }
    }

    const extraRatio = extraVol / Math.max(1e-9, targetSolved.volume)
    const missingRatio = missingVol / Math.max(1e-9, targetSolved.volume)
    const projExtraRatio = projExtra / Math.max(1e-9, targetSolved.domainArea)
    const projMissingRatio = projMissing / Math.max(1e-9, targetSolved.domainArea)
    const volDiffRatio = Math.abs(studentSolved.volume - targetSolved.volume) / Math.max(1e-9, targetSolved.volume)
    const areaDiffRatio = Math.abs(studentSolved.domainArea - targetSolved.domainArea) / Math.max(1e-9, targetSolved.domainArea)

    const isMatch = extraRatio < 0.03 && missingRatio < 0.03 && volDiffRatio < 0.025 && areaDiffRatio < 0.025
    const diagnostics: string[] = []
    if (isMatch) {
      diagnostics.push('投影区域与高度上下限完全覆盖题设立体，所列定限与参考区域一致。')
    } else {
      if (projExtraRatio >= 0.03 || projMissingRatio >= 0.03) {
        const parts: string[] = []
        if (projExtraRatio >= 0.03) parts.push(`多覆盖了约 ${Math.round(projExtraRatio * 100)}%`)
        if (projMissingRatio >= 0.03) parts.push(`漏掉了约 ${Math.round(projMissingRatio * 100)}%`)
        diagnostics.push(`投影区域 D 与题设不重合（${parts.join('，')}）。`)
      } else {
        diagnostics.push(`投影区域 D 面积正确，但高度边界（${axis} 上下限）与题设立体不重合。`)
      }
      if (extraRatio >= 0.03) diagnostics.push(`图中半透明红色区域比正确立体多算了约 ${Math.round(extraRatio * 100)}% 的体积。`)
      if (missingRatio >= 0.03) diagnostics.push(`当前定限还漏算了正确立体约 ${Math.round(missingRatio * 100)}% 的体积。`)
    }

    return {
      status: isMatch ? 'match' : 'mismatch',
      studentDsl: candidate,
      studentVolume: studentSolved.volume,
      targetVolume: targetSolved.volume,
      studentArea: studentSolved.domainArea,
      targetArea: targetSolved.domainArea,
      extraRatio,
      missingRatio,
      projExtraRatio,
      projMissingRatio,
      diagnostics,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '定限表达式无法构成有效积分区域。'
    let hint: string | undefined
    if (input.coord === 'polar' && /(?:极坐标半径须非负|投影上下界颠倒)/.test(message)) {
      hint = '检查极角区间是否让 r(θ) 出现了负值（例如偏心圆 r = 2cosθ 在 (π/2, 3π/2) 上为负，极角应限制在 [-π/2, π/2]）。'
    } else if (/上下界颠倒/.test(message)) {
      hint = '当前区域中存在“下限高于上限”的位置，请对照 3D 图像核对哪一个曲面在上、哪一个在下。'
    } else if (/不允许的标识符/.test(message)) {
      hint = input.coord === 'polar'
        ? `极坐标中投影边界使用 θ，${axis} 上下界可使用 r, θ, ${p1}, ${p2}。`
        : `直角坐标中投影内层使用外层变量（${input.coord === 'cartesian_y' ? p2 : p1}），${axis} 上下界使用 ${p1}, ${p2}。`
    }
    return { status: 'invalid', error: message, hint }
  }
}
