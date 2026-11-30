export type AutoRouteKind = 'integral' | 'surface'

const INTEGRAL_PATTERN = /二重积分|三重积分|累次积分|交换积分次序|柱坐标|球坐标|\\iint|\\iiint|∬|∭/
const MULTIPLE_INTEGRAL_SYMBOL = /(?:\\int|∫)[\s\S]*(?:\\int|∫)/
const INTEGRAL_SYMBOL = /(?:\\int|∫)/
const MULTI_DIFF_PATTERN = /(?:d[xyz]\s*\\,?\s*d[xyz]|dV|d\\sigma|dσ|d\\theta|dθ)/i

const DEFINITE_SURFACE_PATTERN = /圆锥|圆柱|圆台|旋转体|绕\s*[xyzXYZ]\s*轴旋转|旋转曲面|抛物面|双曲面|椭球|马鞍面|球冠|球缺|曲面体/
const UNSUPPORTED_NON_SURFACE_POLYHEDRON = /正八面体|正二十面体|十二面体|非欧/
const REFUSAL_SURFACE_HINT = /曲面体?|圆锥|圆柱|圆台|旋转体|二重积分|三重积分|球冠|球缺|椭球|抛物面|球[^，。；\n]*截面圆|球与[^，。；\n]*(?:坐标平面|平行平面)/

/**
 * Identify statements that unambiguously belong to the surface / multiple-integral lab
 * so the polyhedron panel can route them directly without a wasted polyhedron request.
 */
export function detectDefiniteSurfaceOrIntegral(statement: string): AutoRouteKind | null {
  const s = statement.trim()
  if (!s) return null
  if (
    INTEGRAL_PATTERN.test(s)
    || MULTIPLE_INTEGRAL_SYMBOL.test(s)
    || (INTEGRAL_SYMBOL.test(s) && MULTI_DIFF_PATTERN.test(s))
  ) {
    return 'integral'
  }
  if (DEFINITE_SURFACE_PATTERN.test(s)) {
    return 'surface'
  }
  return null
}

/** Decide whether a polyhedron refusal should fall back to automatic surface/integral routing. */
export function shouldAutoRouteAfterPolyhedronRefusal(statement: string, feedbackText: string): boolean {
  if (detectDefiniteSurfaceOrIntegral(statement) !== null) return true
  if (UNSUPPORTED_NON_SURFACE_POLYHEDRON.test(statement)) return false
  return REFUSAL_SURFACE_HINT.test(`${statement}\n${feedbackText}`)
}

export function describeAutoRouteNotice(kind: AutoRouteKind | 'refusal'): string {
  if (kind === 'integral') return '已识别为重积分题，已自动切换至「AI 曲面/重积分建模」并开始建模'
  if (kind === 'surface') return '已识别为旋转体 / 空间曲面题，已自动切换至「AI 曲面/重积分建模」并开始建模'
  return '多面体引擎判定为曲面 / 重积分题，已自动切换至「AI 曲面/重积分建模」并开始建模'
}
