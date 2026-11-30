import { distance } from './geometryEngine.ts'
import type { DirectorDirective, SceneModel } from './scenes.ts'
import { selectablePoints } from './studentConstruction.ts'
import { refsPlanes } from './customPolyhedron.ts'
import { normalizePlaneHighlights } from './planeHighlights.ts'

export function validateDirective(directive: DirectorDirective, model: SceneModel): DirectorDirective {
  if (!Number.isFinite(directive.id)) throw new Error('导播指令 id 必须有限')
  if (directive.durationMs !== undefined && (!Number.isFinite(directive.durationMs) || directive.durationMs < 0)) throw new Error('动画时长必须为非负数')
  if (directive.setParamValue !== undefined && (!Number.isFinite(directive.setParamValue) || directive.setParamValue < model.parameter.min || directive.setParamValue > model.parameter.max)) throw new Error('导播参数超出当前母题的取值范围')
  const points = selectablePoints(model)
  const checkPoint = (point: string | { x: number; y: number; z: number }) => {
    if (typeof point === 'string') { if (!Object.hasOwn(points, point)) throw new Error(`导播指令引用未知点：${point}`) }
    else if (![point.x, point.y, point.z].every(Number.isFinite)) throw new Error('导播坐标必须有限')
  }
  directive.highlightPoints?.forEach(checkPoint)
  directive.drawAuxLines?.forEach(line => { checkPoint(line.from); checkPoint(line.to); if (line.labelOffset) checkPoint(line.labelOffset) })
  const highlightPlanes = directive.highlightPlanes === undefined ? undefined : refsPlanes(directive.highlightPlanes, model.customTargets)
  const highlights = normalizePlaneHighlights(directive.highlightFaces, directive.highlightCustomPlanes, model.polyhedron.faces, points)
  if (directive.setParamValue !== undefined && directive.setParamValue !== model.value &&
    highlights.highlightCustomPlanes?.some(plane => plane.some(name => !Object.hasOwn(model.points, name)))) {
    throw new Error('Transient intersections require a fixed parameter')
  }
  if (directive.clearOverlays != null && typeof directive.clearOverlays !== 'boolean') throw new Error('清除标注开关应为布尔值')
  if (directive.toggleNormals !== undefined && typeof directive.toggleNormals !== 'boolean') throw new Error('法向量开关应为布尔值')
  if (model.custom && !model.parameter.symbol && directive.setParamValue !== undefined && directive.setParamValue !== 0) throw new Error('静态多面体不接受参数动画')
  if (directive.cameraPosition) checkPoint(directive.cameraPosition)
  if (directive.cameraTarget) checkPoint(directive.cameraTarget)
  if (directive.cameraPreset && !['reset', 'front', 'top', 'side', 'iso', 'demo'].includes(directive.cameraPreset)) throw new Error('未知相机预设')
  if (directive.cameraPosition && distance(directive.cameraPosition, directive.cameraTarget ?? model.center) < 0.05) throw new Error('相机位置不能与观察目标重合')
  return { ...directive, ...highlights, ...(highlightPlanes ? { highlightPlanes } : {}) }
}
