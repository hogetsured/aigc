import * as THREE from 'three'
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js'
import { mathToScene, vec } from './geometryEngine'
import type { Vec3 } from './geometryEngine'
import { constructionArrow, disposeObject, drawingColors } from './sceneRenderer'
import { axisLayout } from './axisLayout'
import { solveGeneralRevolution, solveIntegralRegion, solveRevolutionSolid } from '../../shared/surfaceCompiler'
import type { GeneralRevolutionDSL, IntegralRegionDSL, RevolutionSolidDSL, SurfaceDSL } from '../../shared/surfaceCompiler'
import type { SurfaceHighlightPart } from '../../shared/surfaceGuide'

export type SurfaceDemoMode = 'ray' | 'slice'
export type SurfaceGridMode = 'auto' | 'cartesian' | 'polar'
export type SurfaceSectionMode = 'horizontal' | 'tilted' | 'axial' | 'disk'

export interface SurfaceViewState {
  id: string
  dsl: SurfaceDSL
  param: number
  demoMode: SurfaceDemoMode
  gridMode: SurfaceGridMode
  showProjection: boolean
  showSpheres: boolean
  sectionMode: SurfaceSectionMode
  rayPoint: [number, number] | null
  sliceZ: number | null
  tiltDeg: number | null
  highlightPart: SurfaceHighlightPart
  sweepSwapped?: boolean
  studentOverlay?: IntegralRegionDSL | null
}

type Triple = readonly [number, number, number]
type Axis = 'x' | 'y' | 'z'

const toVec = ([x, y, z]: Triple): Vec3 => vec(x, y, z)

function toScenePos(point: Triple, center: Vec3): [number, number, number] {
  return mathToScene(toVec(point), center)
}

function toWorldPoint([u, v, w]: Triple, axis: Axis): Triple {
  if (axis === 'x') return [w, u, v]
  if (axis === 'y') return [v, w, u]
  return [u, v, w]
}

function projectToZeroPlane([x, y, z]: Triple, axis: Axis): Triple {
  if (axis === 'x') return [0, y, z]
  if (axis === 'y') return [x, 0, z]
  return [x, y, 0]
}

function makeLabel(text: string, className = '', subText?: string) {
  const element = document.createElement('span')
  element.className = `vertex-label surface-canvas-label ${className}`.trim()
  element.append(document.createTextNode(text))
  if (subText) {
    const sub = document.createElement('sub')
    sub.textContent = subText
    element.append(sub)
  }
  return new CSS2DObject(element)
}

function buildLineSegments(points: readonly [Triple, Triple][], center: Vec3, color: string, opacity: number, dashed = false) {
  const flat = new Float32Array(points.length * 6)
  for (let i = 0; i < points.length; i++) {
    const a = toScenePos(points[i][0], center)
    const b = toScenePos(points[i][1], center)
    flat[i * 6] = a[0]; flat[i * 6 + 1] = a[1]; flat[i * 6 + 2] = a[2]
    flat[i * 6 + 3] = b[0]; flat[i * 6 + 4] = b[1]; flat[i * 6 + 5] = b[2]
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(flat, 3))
  const material = dashed
    ? new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: 0.09, gapSize: 0.05, depthWrite: false })
    : new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false })
  const line = new THREE.LineSegments(geometry, material)
  if (dashed) line.computeLineDistances()
  return line
}

function buildPolyline(points: readonly Triple[], center: Vec3, color: string, opacity: number, closed = false, dashed = false) {
  const list = closed && points.length > 2 ? [...points, points[0]] : points
  const flat = new Float32Array(list.length * 3)
  for (let i = 0; i < list.length; i++) {
    const [sx, sy, sz] = toScenePos(list[i], center)
    flat[i * 3] = sx; flat[i * 3 + 1] = sy; flat[i * 3 + 2] = sz
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(flat, 3))
  const material = dashed
    ? new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: 0.08, gapSize: 0.05, depthWrite: false })
    : new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false })
  const line = new THREE.Line(geometry, material)
  if (dashed) line.computeLineDistances()
  return line
}

function buildIndexedSurface(points: readonly Triple[], indices: readonly number[], center: Vec3, color: string, opacity: number, renderOrder = 2) {
  const positions = new Float32Array(points.length * 3)
  for (let i = 0; i < points.length; i++) {
    const [sx, sy, sz] = toScenePos(points[i], center)
    positions[i * 3] = sx; positions[i * 3 + 1] = sy; positions[i * 3 + 2] = sz
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setIndex(Array.from(indices))
  geometry.computeVertexNormals()
  const material = new THREE.MeshStandardMaterial({
    color, transparent: true, opacity, side: THREE.DoubleSide, roughness: 0.45, metalness: 0.04, depthWrite: false,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.renderOrder = renderOrder
  return mesh
}

function buildAnnularCap(outerRing: readonly Triple[], innerRing: readonly Triple[], center: Vec3, color: string, opacity: number, renderOrder = 2) {
  const segs = outerRing.length
  const positions = new Float32Array(segs * 2 * 3)
  const indices: number[] = []
  for (let i = 0; i < segs; i++) {
    const o = toScenePos(outerRing[i], center)
    const n = toScenePos(innerRing[i], center)
    positions[i * 6] = o[0]; positions[i * 6 + 1] = o[1]; positions[i * 6 + 2] = o[2]
    positions[i * 6 + 3] = n[0]; positions[i * 6 + 4] = n[1]; positions[i * 6 + 5] = n[2]
    const next = (i + 1) % segs
    const a = i * 2, b = i * 2 + 1, c = next * 2 + 1, d = next * 2
    indices.push(a, b, c, a, c, d)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color, transparent: true, opacity, side: THREE.DoubleSide, roughness: 0.45, metalness: 0.04, depthWrite: false,
  }))
  mesh.renderOrder = renderOrder
  return mesh
}

function buildSideCurtain(
  lower: readonly Triple[],
  upper: readonly Triple[],
  uSteps: number,
  vSteps: number,
  center: Vec3,
  color: string = drawingColors.indigo,
  opacity = 0.13,
  renderOrder = 1,
) {
  const cols = vSteps + 1
  const edgeIndices: number[] = []
  const ring: number[] = []
  for (let j = 0; j <= vSteps; j++) ring.push(j)
  for (let i = 1; i <= uSteps; i++) ring.push(i * cols + vSteps)
  for (let j = vSteps - 1; j >= 0; j--) ring.push(uSteps * cols + j)
  for (let i = uSteps - 1; i >= 0; i--) ring.push(i * cols)

  const positions = new Float32Array(ring.length * 2 * 3)
  for (let k = 0; k < ring.length; k++) {
    const idx = ring[k]
    const lo = toScenePos(lower[idx], center)
    const hi = toScenePos(upper[idx], center)
    positions[k * 6] = lo[0]; positions[k * 6 + 1] = lo[1]; positions[k * 6 + 2] = lo[2]
    positions[k * 6 + 3] = hi[0]; positions[k * 6 + 4] = hi[1]; positions[k * 6 + 5] = hi[2]
    if (k + 1 < ring.length) {
      const a = k * 2, b = k * 2 + 1, c = (k + 1) * 2 + 1, d = (k + 1) * 2
      edgeIndices.push(a, b, c, a, c, d)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setIndex(edgeIndices)
  geometry.computeVertexNormals()
  const material = new THREE.MeshStandardMaterial({
    color, transparent: true, opacity, side: THREE.DoubleSide, roughness: 0.6, metalness: 0, depthWrite: false,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.renderOrder = renderOrder
  return mesh
}

function buildCurtainStripMesh(lower: readonly Triple[], upper: readonly Triple[], center: Vec3, color: string, opacity: number, renderOrder = 5) {
  const count = Math.min(lower.length, upper.length)
  const positions = new Float32Array(count * 2 * 3)
  const indices: number[] = []
  for (let i = 0; i < count; i++) {
    const lo = toScenePos(lower[i], center)
    const hi = toScenePos(upper[i], center)
    positions[i * 6] = lo[0]; positions[i * 6 + 1] = lo[1]; positions[i * 6 + 2] = lo[2]
    positions[i * 6 + 3] = hi[0]; positions[i * 6 + 4] = hi[1]; positions[i * 6 + 5] = hi[2]
    if (i + 1 < count) {
      const a = i * 2, b = i * 2 + 1, c = (i + 1) * 2 + 1, d = (i + 1) * 2
      indices.push(a, b, c, a, c, d)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color, transparent: true, opacity, side: THREE.DoubleSide, roughness: 0.45, metalness: 0.04, depthWrite: false,
  }))
  mesh.renderOrder = renderOrder
  return mesh
}

function buildProjectionArrow(start: Triple, end: Triple, center: Vec3, color: string, radius: number) {
  const s = new THREE.Vector3(...toScenePos(start, center))
  const e = new THREE.Vector3(...toScenePos(end, center))
  const delta = e.clone().sub(s)
  const len = delta.length()
  if (len < 0.08) return buildMarker(end, center, color, Math.max(0.036, radius * 0.018))
  return constructionArrow(delta.normalize(), s, len, color, Math.min(0.18, len * 0.34), Math.min(0.085, len * 0.18))
}

function buildRightAngleMark(vertex: Triple, towardA: Triple, towardB: Triple, size: number, center: Vec3, color: string) {
  const unit = ([x, y, z]: Triple): Triple => {
    const l = Math.hypot(x, y, z)
    return l > 1e-9 ? [x / l, y / l, z / l] : [0, 0, 0]
  }
  const uA = unit([towardA[0] - vertex[0], towardA[1] - vertex[1], towardA[2] - vertex[2]])
  const uB = unit([towardB[0] - vertex[0], towardB[1] - vertex[1], towardB[2] - vertex[2]])
  const p1: Triple = [vertex[0] + size * uA[0], vertex[1] + size * uA[1], vertex[2] + size * uA[2]]
  const p2: Triple = [p1[0] + size * uB[0], p1[1] + size * uB[1], p1[2] + size * uB[2]]
  const p3: Triple = [vertex[0] + size * uB[0], vertex[1] + size * uB[1], vertex[2] + size * uB[2]]
  return buildPolyline([p1, p2, p3], center, color, 0.96)
}

function formatPiAngleCompact(theta: number): string {
  const unit = Math.PI / 12
  const k = Math.round(theta / unit)
  if (Math.abs(theta - k * unit) < 0.012) {
    if (k === 0) return '0'
    const sign = k < 0 ? '-' : ''
    const ak = Math.abs(k)
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
    const d = gcd(ak, 12)
    const num = ak / d
    const den = 12 / d
    const nStr = num === 1 ? '' : String(num)
    return den === 1 ? `${sign}${nStr}π` : `${sign}${nStr}π/${den}`
  }
  return `${theta.toFixed(2)}`
}

function buildMarker(point: Triple, center: Vec3, color: string, radius: number) {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 18, 18),
    new THREE.MeshBasicMaterial({ color }),
  )
  mesh.position.set(...toScenePos(point, center))
  mesh.renderOrder = 8
  return mesh
}

function buildFanFill(contour: readonly Triple[], center: Vec3, color: string, opacity: number) {
  if (contour.length < 3) return null
  const mean: [number, number, number] = [0, 0, 0]
  for (const [x, y, z] of contour) { mean[0] += x; mean[1] += y; mean[2] += z }
  mean[0] /= contour.length; mean[1] /= contour.length; mean[2] /= contour.length
  const positions = new Float32Array((contour.length + 1) * 3)
  const [mx, my, mz] = toScenePos(mean, center)
  positions[0] = mx; positions[1] = my; positions[2] = mz
  for (let i = 0; i < contour.length; i++) {
    const [sx, sy, sz] = toScenePos(contour[i], center)
    positions[(i + 1) * 3] = sx; positions[(i + 1) * 3 + 1] = sy; positions[(i + 1) * 3 + 2] = sz
  }
  const indices: number[] = []
  for (let i = 1; i <= contour.length; i++) {
    const next = i === contour.length ? 1 : i + 1
    indices.push(0, i, next)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }),
  )
  mesh.renderOrder = 5
  return mesh
}

function buildSphereGuide(
  centerWorld: Triple,
  radius: number,
  axis: Axis,
  sceneCenter: Vec3,
  color: string,
  labelText: string,
  showLabel: boolean,
  emphasized: boolean,
) {
  const holder = new THREE.Group()
  const pos = toScenePos(centerWorld, sceneCenter)
  const shell = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 36, 24),
    new THREE.MeshStandardMaterial({
      color, transparent: true, opacity: emphasized ? 0.24 : 0.11, side: THREE.DoubleSide, roughness: 0.4, metalness: 0.05, depthWrite: false,
    }),
  )
  shell.position.set(...pos)
  shell.renderOrder = emphasized ? 5 : 3
  holder.add(shell)

  const [cx, cy, cz] = centerWorld
  const ringPoints = (plane: 'xy' | 'xz' | 'yz'): Triple[] => Array.from({ length: 72 }, (_, i) => {
    const a = 2 * Math.PI * i / 72
    if (plane === 'xy') return [cx + radius * Math.cos(a), cy + radius * Math.sin(a), cz]
    if (plane === 'xz') return [cx + radius * Math.cos(a), cy, cz + radius * Math.sin(a)]
    return [cx, cy + radius * Math.cos(a), cz + radius * Math.sin(a)]
  })
  holder.add(buildPolyline(ringPoints('xy'), sceneCenter, color, emphasized ? 0.92 : 0.52, true))
  holder.add(buildPolyline(ringPoints('xz'), sceneCenter, color, emphasized ? 0.65 : 0.35, true, true))
  holder.add(buildPolyline(ringPoints('yz'), sceneCenter, color, emphasized ? 0.65 : 0.35, true, true))
  holder.add(buildMarker(centerWorld, sceneCenter, color, Math.max(0.035, radius * 0.03)))
  if (emphasized) {
    const radialOffset = toWorldPoint([radius, 0, 0], axis)
    const edgePt: Triple = [cx + radialOffset[0], cy + radialOffset[1], cz + radialOffset[2]]
    holder.add(buildPolyline([centerWorld, edgePt], sceneCenter, color, 0.95))
    holder.add(buildMarker(edgePt, sceneCenter, color, Math.max(0.04, radius * 0.032)))
  }
  if (showLabel || emphasized) {
    const [prefix, sub] = labelText.split('_')
    const label = makeLabel(prefix, 'surface-point-label', sub)
    label.position.set(pos[0] + 0.12, pos[1] + 0.08, pos[2])
    holder.add(label)
  }
  return holder
}

export class SurfaceSceneVisual {
  readonly group = new THREE.Group()
  private staticGroup = new THREE.Group()
  private dynamicGroup = new THREE.Group()
  private overlayGroup = new THREE.Group()
  private axesGroup = new THREE.Group()
  private staticKey = ''
  private dynamicKey = ''
  private overlayKey = ''
  private overlayRadius = 0
  private axesKey = ''
  private framing = { center: vec(0, 0, 0), radius: 2, floorY: -1 }

  constructor() {
    this.group.add(this.staticGroup, this.dynamicGroup, this.overlayGroup, this.axesGroup)
    this.group.visible = false
  }

  getFraming() {
    return this.framing
  }

  update(view: SurfaceViewState, axes: boolean, showCanvasLabels: boolean) {
    this.group.visible = true
    if (view.dsl.kind === 'integral_region') {
      this.updateIntegral(view, view.dsl, axes, showCanvasLabels)
    } else {
      if (this.overlayKey) {
        this.overlayKey = ''
        this.overlayRadius = 0
        this.clearChild(this.overlayGroup)
      }
      if (view.dsl.kind === 'general_revolution') {
        this.updateGeneralRevolution(view, view.dsl, axes, showCanvasLabels)
      } else {
        this.updateRevolution(view, view.dsl, axes, showCanvasLabels)
      }
    }
  }

  private clearChild(holder: THREE.Group) {
    while (holder.children.length) disposeObject(holder.children[0])
  }

  private updateAxes(bounds: { min: Triple; max: Triple; center: Triple }, center: Vec3, axes: boolean) {
    const key = `${axes}|${bounds.min.join(',')}|${bounds.max.join(',')}`
    if (key === this.axesKey) return
    this.axesKey = key
    this.clearChild(this.axesGroup)
    if (!axes) return
    const corners: Vec3[] = [
      vec(Math.min(bounds.min[0], 0), Math.min(bounds.min[1], 0), Math.min(bounds.min[2], 0)),
      vec(Math.max(bounds.max[0], 0), Math.max(bounds.max[1], 0), Math.max(bounds.max[2], 0)),
    ]
    const layout = axisLayout(corners, vec(0, 0, 0))
    const originScene = new THREE.Vector3(...toScenePos([0, 0, 0], center))
    const headLen = 0.22 * layout.scale, headWidth = 0.095 * layout.scale
    const defs: { name: string; dir: THREE.Vector3; len: number; color: string }[] = [
      { name: 'x', dir: new THREE.Vector3(0, 0, 1), len: layout.lengths[0], color: '#B45353' },
      { name: 'y', dir: new THREE.Vector3(1, 0, 0), len: layout.lengths[1], color: drawingColors.indigo },
      { name: 'z', dir: new THREE.Vector3(0, 1, 0), len: layout.lengths[2], color: drawingColors.blue },
    ]
    for (const def of defs) {
      this.axesGroup.add(constructionArrow(def.dir, originScene, def.len, def.color, headLen, headWidth))
      const label = makeLabel(def.name, 'axis-label')
      const tip = originScene.clone().addScaledVector(def.dir, def.len + 0.18 * layout.scale)
      label.position.copy(tip)
      this.axesGroup.add(label)
    }
  }

  private updateIntegral(view: SurfaceViewState, dsl: IntegralRegionDSL, axes: boolean, showCanvasLabels: boolean) {
    const solved = solveIntegralRegion(dsl, view.param, view.demoMode, {
      rayPoint: view.rayPoint ?? undefined,
      sliceZ: view.sliceZ ?? undefined,
      swapCartesianOrder: Boolean(view.sweepSwapped),
    })
    const axis = solved.axis
    const center = toVec(solved.bounds.center)
    const dx = solved.bounds.max[0] - solved.bounds.min[0]
    const dy = solved.bounds.max[1] - solved.bounds.min[1]
    const dz = Math.max(solved.bounds.max[2], 0) - Math.min(solved.bounds.min[2], 0)
    const radius = Math.max(1.2, Math.hypot(dx, dy, dz) * 0.56)
    const floorY = Math.min(solved.bounds.min[2], 0) - center.z - 0.1
    this.framing = { center, radius, floorY }

    const oKey = view.studentOverlay
      ? JSON.stringify([view.id, view.studentOverlay.domain, view.studentOverlay.zLowExpr, view.studentOverlay.zHighExpr])
      : 'none'
    if (oKey !== this.overlayKey) {
      this.overlayKey = oKey
      this.overlayRadius = 0
      this.clearChild(this.overlayGroup)
      if (view.studentOverlay) {
        try {
          const ov = solveIntegralRegion(view.studentOverlay, 0.5, 'ray')
          const { uSteps: ou, vSteps: ovSteps, lower: oLow, upper: oUp, indices: oIdx } = ov.mesh
          const oCols = ovSteps + 1
          this.overlayGroup.add(buildIndexedSurface(oUp, oIdx, center, '#E05252', 0.22, 4))
          this.overlayGroup.add(buildIndexedSurface(oLow, oIdx, center, '#E05252', 0.14, 4))
          this.overlayGroup.add(buildSideCurtain(oLow, oUp, ou, ovSteps, center, '#E05252', 0.14, 4))

          const redEdges: [Triple, Triple][] = []
          const addLoop = (arr: readonly Triple[]) => {
            for (let j = 0; j < ovSteps; j++) redEdges.push([arr[j], arr[j + 1]], [arr[ou * oCols + j], arr[ou * oCols + j + 1]])
            for (let i = 0; i < ou; i++) redEdges.push([arr[i * oCols], arr[(i + 1) * oCols]], [arr[i * oCols + ovSteps], arr[(i + 1) * oCols + ovSteps]])
          }
          addLoop(oUp)
          addLoop(oLow)
          this.overlayGroup.add(buildLineSegments(redEdges, center, '#DC2626', 0.85))

          const oProj = oLow.map(pt => projectToZeroPlane(pt, axis))
          const projEdges: [Triple, Triple][] = []
          for (let i = 0; i < ou; i++) {
            projEdges.push([oProj[i * oCols], oProj[(i + 1) * oCols]], [oProj[i * oCols + ovSteps], oProj[(i + 1) * oCols + ovSteps]])
          }
          for (let j = 0; j < ovSteps; j++) {
            projEdges.push([oProj[j], oProj[j + 1]], [oProj[ou * oCols + j], oProj[ou * oCols + j + 1]])
          }
          this.overlayGroup.add(buildLineSegments(projEdges, center, '#DC2626', 0.88, true))

          const odx = Math.max(solved.bounds.max[0], ov.bounds.max[0]) - Math.min(solved.bounds.min[0], ov.bounds.min[0])
          const ody = Math.max(solved.bounds.max[1], ov.bounds.max[1]) - Math.min(solved.bounds.min[1], ov.bounds.min[1])
          const odz = Math.max(solved.bounds.max[2], ov.bounds.max[2], 0) - Math.min(solved.bounds.min[2], ov.bounds.min[2], 0)
          this.overlayRadius = Math.max(radius, Math.hypot(odx, ody, odz) * 0.56)
        } catch {
          this.overlayRadius = 0
        }
      }
    }
    if (this.overlayRadius > radius) {
      this.framing = { center, radius: this.overlayRadius, floorY }
    }

    const hl = view.highlightPart
    const showProj = view.showProjection || hl === 'projection' || hl === 'intersection'
    const sKey = `${view.id}|${view.gridMode}|${showProj}|${hl}|${showCanvasLabels}`
    if (sKey !== this.staticKey) {
      this.staticKey = sKey
      this.clearChild(this.staticGroup)
      const { uSteps, vSteps, lower, upper, indices } = solved.mesh
      const cols = vSteps + 1

      const upperColor = hl === 'upper' ? drawingColors.amber : drawingColors.blue
      const upperOpacity = hl === 'upper' ? 0.52 : hl === 'lower' || hl === 'projection' ? 0.14 : 0.34
      const lowerColor = hl === 'lower' ? drawingColors.amber : drawingColors.hidden
      const lowerOpacity = hl === 'lower' ? 0.48 : hl === 'upper' || hl === 'projection' ? 0.11 : 0.22

      this.staticGroup.add(buildIndexedSurface(upper, indices, center, upperColor, upperOpacity, 3))
      this.staticGroup.add(buildIndexedSurface(lower, indices, center, lowerColor, lowerOpacity, 2))
      this.staticGroup.add(buildSideCurtain(lower, upper, uSteps, vSteps, center))

      const stride = view.gridMode === 'auto' ? 4 : 3
      const gridSegments: [Triple, Triple][] = []
      for (let i = 0; i <= uSteps; i += stride) {
        for (let j = 0; j < vSteps; j++) {
          const idx = i * cols + j
          gridSegments.push([upper[idx], upper[idx + 1]], [lower[idx], lower[idx + 1]])
        }
      }
      for (let j = 0; j <= vSteps; j += stride) {
        for (let i = 0; i < uSteps; i++) {
          const idx = i * cols + j
          gridSegments.push([upper[idx], upper[idx + cols]], [lower[idx], lower[idx + cols]])
        }
      }
      this.staticGroup.add(buildLineSegments(gridSegments, center, drawingColors.ink, 0.22))

      const ridgeSegments: [Triple, Triple][] = []
      const addBoundaryLoop = (arr: readonly Triple[]) => {
        for (let j = 0; j < vSteps; j++) {
          ridgeSegments.push([arr[j], arr[j + 1]], [arr[uSteps * cols + j], arr[uSteps * cols + j + 1]])
        }
        for (let i = 0; i < uSteps; i++) {
          ridgeSegments.push([arr[i * cols], arr[(i + 1) * cols]], [arr[i * cols + vSteps], arr[(i + 1) * cols + vSteps]])
        }
      }
      addBoundaryLoop(upper)
      addBoundaryLoop(lower)
      this.staticGroup.add(buildLineSegments(ridgeSegments, center, drawingColors.ink, 0.68))

      if (view.gridMode === 'polar' || (view.gridMode === 'auto' && dsl.domain.coord === 'polar')) {
        const projPoints = lower.map(pt => projectToZeroPlane(pt, axis))
        let maxR = 0
        for (const pt of projPoints) maxR = Math.max(maxR, Math.hypot(pt[0], pt[1], pt[2]))
        const rings: [Triple, Triple][] = []
        for (const frac of [0.33, 0.66, 1]) {
          const rad = maxR * frac
          for (let k = 0; k < 48; k++) {
            const a0 = 2 * Math.PI * k / 48, a1 = 2 * Math.PI * (k + 1) / 48
            rings.push([toWorldPoint([rad * Math.cos(a0), rad * Math.sin(a0), 0], axis), toWorldPoint([rad * Math.cos(a1), rad * Math.sin(a1), 0], axis)])
          }
        }
        for (let k = 0; k < 8; k++) {
          const a = Math.PI * k / 4
          rings.push([toWorldPoint([0, 0, 0], axis), toWorldPoint([maxR * Math.cos(a), maxR * Math.sin(a), 0], axis)])
        }
        this.staticGroup.add(buildLineSegments(rings, center, drawingColors.indigo, 0.22, true))
      }

      if (showProj) {
        const projPts: Triple[] = lower.map(pt => projectToZeroPlane(pt, axis))
        this.staticGroup.add(buildIndexedSurface(projPts, indices, center, drawingColors.indigo, hl === 'projection' ? 0.30 : 0.14, 1))
        const projEdges: [Triple, Triple][] = []
        for (let i = 0; i < uSteps; i++) {
          projEdges.push([projPts[i * cols + vSteps], projPts[(i + 1) * cols + vSteps]])
          projEdges.push([projPts[i * cols], projPts[(i + 1) * cols]])
        }
        for (let j = 0; j < vSteps; j++) {
          projEdges.push([projPts[j], projPts[j + 1]], [projPts[uSteps * cols + j], projPts[uSteps * cols + j + 1]])
        }
        this.staticGroup.add(buildLineSegments(projEdges, center, hl === 'projection' ? drawingColors.amber : drawingColors.indigo, hl === 'projection' ? 0.94 : 0.62))

        const drops: [Triple, Triple][] = []
        for (const i of [0, Math.floor(uSteps / 4), Math.floor(uSteps / 2), Math.floor(uSteps * 3 / 4)]) {
          const pt = upper[i * cols + vSteps]
          const pr = projectToZeroPlane(pt, axis)
          if (Math.hypot(pt[0] - pr[0], pt[1] - pr[1], pt[2] - pr[2]) > 1e-4) drops.push([pt, pr])
        }
        this.staticGroup.add(buildLineSegments(drops, center, drawingColors.indigo, 0.35, true))
        const anchor = projPts[Math.floor(uSteps / 4) * cols + vSteps]
        const label = makeLabel('D', 'surface-domain-label', solved.planeLabel)
        const nudge = toWorldPoint([0, 0, 0.05], axis)
        label.position.set(...toScenePos([anchor[0] * 1.08 + nudge[0], anchor[1] * 1.08 + nudge[1], anchor[2] * 1.08 + nudge[2]], center))
        this.staticGroup.add(label)
      }

      if (hl === 'intersection') {
        if (solved.intersectionSegments3D.length) {
          this.staticGroup.add(buildLineSegments(solved.intersectionSegments3D, center, '#D94848', 0.98))
        }
        const dropLines: [Triple, Triple][] = []
        for (const pt of solved.dropPoints3D) {
          const pr = projectToZeroPlane(pt, axis)
          dropLines.push([pt, pr])
          this.staticGroup.add(buildMarker(pt, center, '#D94848', Math.max(0.036, radius * 0.018)))
          this.staticGroup.add(buildMarker(pr, center, drawingColors.indigo, Math.max(0.034, radius * 0.016)))
        }
        if (dropLines.length) this.staticGroup.add(buildLineSegments(dropLines, center, '#D94848', 0.72, true))
      }
    }

    const rpKey = view.rayPoint ? `${view.rayPoint[0].toFixed(3)},${view.rayPoint[1].toFixed(3)}` : 'auto'
    const szKey = view.sliceZ !== null ? view.sliceZ.toFixed(3) : 'param'
    const dKey = `${view.id}|${view.demoMode}|${view.param.toFixed(4)}|${rpKey}|${szKey}|${Boolean(view.sweepSwapped)}|${showCanvasLabels}`
    if (dKey !== this.dynamicKey) {
      this.dynamicKey = dKey
      this.clearChild(this.dynamicGroup)
      if (solved.mode === 'ray') {
        const dotR = Math.max(0.042, radius * 0.02)
        if (view.rayPoint !== null) {
          const { x, y, zLow, zHigh, rayStart, rayEnd, projPoint } = solved.ray
          if (Math.abs(zLow) > 1e-4) {
            this.dynamicGroup.add(buildPolyline([projPoint, rayStart], center, drawingColors.amber, 0.65, false, true))
          }
          this.dynamicGroup.add(buildPolyline([rayStart, rayEnd], center, drawingColors.amber, 0.98))
          this.dynamicGroup.add(buildMarker(projPoint, center, drawingColors.indigo, dotR * 0.85))
          this.dynamicGroup.add(buildMarker(rayStart, center, drawingColors.amber, dotR))
          this.dynamicGroup.add(buildMarker(rayEnd, center, drawingColors.amber, dotR))

          const offset = toWorldPoint([0, 0.14, 0], axis)
          const w1Label = makeLabel(axis, 'surface-point-label', '1')
          w1Label.element.append(document.createTextNode(`=${zLow.toFixed(2)}`))
          w1Label.position.set(...toScenePos([rayStart[0] + offset[0], rayStart[1] + offset[1], rayStart[2] + offset[2]], center))
          const w2Label = makeLabel(axis, 'surface-point-label', '2')
          w2Label.element.append(document.createTextNode(`=${zHigh.toFixed(2)}`))
          w2Label.position.set(...toScenePos([rayEnd[0] + offset[0], rayEnd[1] + offset[1], rayEnd[2] + offset[2]], center))
          this.dynamicGroup.add(w1Label, w2Label)
          const baseLabel = makeLabel(`(${x.toFixed(2)}, ${y.toFixed(2)})`, 'surface-point-label')
          const baseShift = toWorldPoint([0, -0.1, -0.06], axis)
          baseLabel.position.set(...toScenePos([projPoint[0] + baseShift[0], projPoint[1] + baseShift[1], projPoint[2] + baseShift[2]], center))
          this.dynamicGroup.add(baseLabel)
        } else if (view.sweepSwapped && solved.swappedSweep) {
          const sw = solved.swappedSweep
          for (const iv of sw.intervals) {
            if (iv.curtainLower.length >= 2) {
              this.dynamicGroup.add(buildCurtainStripMesh(iv.curtainLower, iv.curtainUpper, center, drawingColors.amber, 0.36, 5))
              this.dynamicGroup.add(buildPolyline(iv.curtainUpper, center, drawingColors.amber, 0.98))
              this.dynamicGroup.add(buildPolyline(iv.curtainLower, center, drawingColors.amber, 0.78))
              this.dynamicGroup.add(buildPolyline([iv.curtainLower[0], iv.curtainUpper[0]], center, drawingColors.amber, 0.86))
              this.dynamicGroup.add(buildPolyline([iv.curtainLower[iv.curtainLower.length - 1], iv.curtainUpper[iv.curtainUpper.length - 1]], center, drawingColors.amber, 0.86))
            }
            this.dynamicGroup.add(buildProjectionArrow(iv.projStart, iv.projEnd, center, drawingColors.amber, radius))
            this.dynamicGroup.add(buildMarker(iv.projStart, center, drawingColors.indigo, dotR * 0.8))
            this.dynamicGroup.add(buildMarker(iv.projEnd, center, drawingColors.amber, dotR))
          }
          if (sw.intervals.length > 0) {
            const anchor = sw.intervals[sw.intervals.length - 1].projEnd
            const splitTag = sw.intervals.length > 1 ? ` · 分裂 ${sw.intervals.length} 段` : ''
            const label = makeLabel(`${sw.varSymbol}₀=${sw.wValue.toFixed(2)}${splitTag}`, 'surface-point-label')
            const shift = toWorldPoint([0.08, 0.08, 0.04], axis)
            label.position.set(...toScenePos([anchor[0] + shift[0], anchor[1] + shift[1], anchor[2] + shift[2]], center))
            this.dynamicGroup.add(label)
          }
        } else if (solved.sweep) {
          const sw = solved.sweep
          const { uSteps, vSteps, lower, upper } = solved.mesh
          const cols = vSteps + 1
          const cutRows = Math.max(0, Math.min(uSteps, Math.round(sw.sweptFrac * uSteps)))
          if (cutRows >= 1) {
            const subIndices: number[] = []
            const flip = (dsl.domain.coord === 'polar' || dsl.domain.coord === 'cartesian_y') !== (axis === 'y')
            for (let i = 0; i < cutRows; i++) {
              for (let j = 0; j < vSteps; j++) {
                const a = i * cols + j, b = a + cols, c = b + 1, d = a + 1
                if (flip) subIndices.push(a, d, c, a, c, b)
                else subIndices.push(a, b, c, a, c, d)
              }
            }
            const count = (cutRows + 1) * cols
            this.dynamicGroup.add(buildIndexedSurface(upper.slice(0, count), subIndices, center, '#F59E0B', 0.14, 2))
            this.dynamicGroup.add(buildIndexedSurface(lower.slice(0, count), subIndices, center, '#F59E0B', 0.08, 2))
          }
          if (sw.stripLength > 1e-5 && sw.curtainLower.length >= 2) {
            this.dynamicGroup.add(buildCurtainStripMesh(sw.curtainLower, sw.curtainUpper, center, drawingColors.amber, 0.40, 5))
            this.dynamicGroup.add(buildPolyline(sw.curtainUpper, center, drawingColors.amber, 0.98))
            this.dynamicGroup.add(buildPolyline(sw.curtainLower, center, drawingColors.amber, 0.80))
            this.dynamicGroup.add(buildPolyline([sw.curtainLower[0], sw.curtainUpper[0]], center, drawingColors.amber, 0.88))
            this.dynamicGroup.add(buildPolyline([sw.curtainLower[sw.curtainLower.length - 1], sw.curtainUpper[sw.curtainUpper.length - 1]], center, drawingColors.amber, 0.88))
          }
          if (sw.kind === 'polar') {
            this.dynamicGroup.add(buildMarker(sw.projOrigin, center, drawingColors.indigo, dotR * 0.92))
            if (sw.vLow > 1e-4) {
              this.dynamicGroup.add(buildPolyline([sw.projOrigin, sw.projStart], center, drawingColors.amber, 0.60, false, true))
            }
          }
          if (sw.stripLength > 1e-5) {
            this.dynamicGroup.add(buildProjectionArrow(sw.projStart, sw.projEnd, center, drawingColors.amber, radius))
            this.dynamicGroup.add(buildMarker(sw.projStart, center, drawingColors.indigo, dotR * 0.82))
          }
          this.dynamicGroup.add(buildMarker(sw.projEnd, center, drawingColors.amber, dotR))

          if (sw.stripLength > 1e-4 && sw.midColumn.thickness > 1e-4) {
            this.dynamicGroup.add(buildPolyline([sw.midColumn.rayStart, sw.midColumn.rayEnd], center, '#B45309', 0.72, false, true))
            this.dynamicGroup.add(buildMarker(sw.midColumn.rayEnd, center, '#B45309', dotR * 0.72))
            if (showCanvasLabels) {
              const midShift = toWorldPoint([0, 0.12, 0.08], axis)
              const hLabel = makeLabel(`Δ${axis}=${sw.midColumn.thickness.toFixed(2)}`, 'surface-point-label')
              hLabel.position.set(...toScenePos([sw.midColumn.rayEnd[0] + midShift[0], sw.midColumn.rayEnd[1] + midShift[1], sw.midColumn.rayEnd[2] + midShift[2]], center))
              this.dynamicGroup.add(hLabel)
            }
          }
          const sweepTag = sw.kind === 'polar'
            ? `θ=${formatPiAngleCompact(sw.uValue)} (r:${sw.vLow.toFixed(2)}→${sw.vHigh.toFixed(2)})`
            : `${sw.varSymbol}₀=${sw.uValue.toFixed(2)}`
          const sweepLabel = makeLabel(sweepTag, 'surface-point-label')
          const tipShift = toWorldPoint([0.08, -0.08, 0.04], axis)
          sweepLabel.position.set(...toScenePos([sw.projEnd[0] + tipShift[0], sw.projEnd[1] + tipShift[1], sw.projEnd[2] + tipShift[2]], center))
          this.dynamicGroup.add(sweepLabel)
        }
      } else {
        const { w0, quad3D, contourSegments3D } = solved.slice
        const planeMesh = buildFanFill(quad3D, center, drawingColors.blue, 0.14)
        if (planeMesh) this.dynamicGroup.add(planeMesh)
        this.dynamicGroup.add(buildPolyline(quad3D, center, drawingColors.blue, 0.48, true, true))
        if (contourSegments3D.length) {
          this.dynamicGroup.add(buildLineSegments(contourSegments3D, center, drawingColors.amber, 0.96))
        }
        const zLabel = makeLabel(`${axis} = ${w0.toFixed(2)}`, 'surface-point-label')
        zLabel.position.set(...toScenePos(quad3D[2], center))
        this.dynamicGroup.add(zLabel)
      }
    }

    this.updateAxes(solved.bounds, center, axes)
  }

  private updateRevolution(view: SurfaceViewState, dsl: RevolutionSolidDSL, axes: boolean, showCanvasLabels: boolean) {
    const mode = view.sectionMode === 'disk' ? 'horizontal' : view.sectionMode
    const solved = solveRevolutionSolid(dsl, view.param, mode, { tiltDeg: view.tiltDeg ?? undefined })
    const axis = solved.axis
    const center = toVec(solved.bounds.center)
    const dx = solved.bounds.max[0] - solved.bounds.min[0]
    const dy = solved.bounds.max[1] - solved.bounds.min[1]
    const dz = solved.bounds.max[2] - solved.bounds.min[2]
    const radius = Math.max(1.2, Math.hypot(dx, dy, dz) * 0.56)
    const floorY = Math.min(solved.bounds.min[2], 0) - center.z - 0.1
    this.framing = { center, radius, floorY }

    const hl = view.highlightPart
    const forceInscribed = hl === 'inscribed_sphere'
    const forceCircum = hl === 'circumscribed_sphere'
    const showSpheres = view.showSpheres || Boolean(dsl.showInscribedSphere) || Boolean(dsl.showCircumscribedSphere) || forceInscribed || forceCircum
    const cutFrac = mode === 'axial'
      ? Math.max(0, Math.min(1, (view.param - dsl.parameter.min) / Math.max(1e-6, dsl.parameter.max - dsl.parameter.min)))
      : 0
    const sKey = `${view.id}|${view.gridMode}|${showSpheres}|${hl}|${mode === 'axial' ? cutFrac.toFixed(3) : 'closed'}|${showCanvasLabels}`
    if (sKey !== this.staticKey) {
      this.staticKey = sKey
      this.clearChild(this.staticGroup)

      const uSegs = 64, vSegs = 24
      const baseR = dsl.baseRadius
      const topR = dsl.shape === 'cylinder' ? baseR : dsl.shape === 'frustum' ? dsl.topRadius : 0
      const h = solved.height
      const startAngle = (Math.PI * cutFrac) / 2
      const spanAngle = 2 * Math.PI - 2 * startAngle
      const isCutaway = cutFrac > 0.01
      const radiusAt = (t: number) => dsl.shape === 'sphere'
        ? baseR * Math.sin(Math.PI * t)
        : baseR * (1 - t) + topR * t
      const wAt = (t: number) => dsl.shape === 'sphere'
        ? baseR * (1 - Math.cos(Math.PI * t))
        : h * t

      const pts: Triple[] = []
      const indices: number[] = []
      for (let i = 0; i <= vSegs; i++) {
        const t = i / vSegs, rad = radiusAt(t), w = wAt(t)
        for (let j = 0; j <= uSegs; j++) {
          const a = startAngle + spanAngle * j / uSegs
          pts.push(toWorldPoint([rad * Math.cos(a), rad * Math.sin(a), w], axis))
        }
      }
      const cols = uSegs + 1
      for (let i = 0; i < vSegs; i++) {
        for (let j = 0; j < uSegs; j++) {
          const a = i * cols + j, b = a + cols, c = b + 1, d = a + 1
          indices.push(a, b, c, a, c, d)
        }
      }
      this.staticGroup.add(buildIndexedSurface(pts, indices, center, drawingColors.blue, 0.22, 2))

      const circleArc = (rad: number, w: number): Triple[] => Array.from({ length: 73 }, (_, k) => {
        const a = startAngle + spanAngle * k / 72
        return toWorldPoint([rad * Math.cos(a), rad * Math.sin(a), w], axis)
      })
      if (dsl.shape !== 'sphere') {
        this.staticGroup.add(buildPolyline(circleArc(baseR, 0), center, drawingColors.ink, 0.72, !isCutaway))
        if (topR > 1e-6) this.staticGroup.add(buildPolyline(circleArc(topR, h), center, drawingColors.ink, 0.72, !isCutaway))
      } else {
        this.staticGroup.add(buildPolyline(circleArc(baseR, baseR), center, drawingColors.ink, 0.55, !isCutaway))
      }

      const meridianCount = view.gridMode === 'cartesian' ? 12 : 8
      const meridianAngles: number[] = []
      for (let m = 0; m < meridianCount; m++) {
        const a = 2 * Math.PI * m / meridianCount
        if (a >= startAngle - 1e-6 && a <= startAngle + spanAngle + 1e-6) meridianAngles.push(a)
      }
      if (isCutaway) meridianAngles.push(startAngle, startAngle + spanAngle)
      const meridians: [Triple, Triple][] = []
      for (const a of meridianAngles) {
        for (let i = 0; i < vSegs; i++) {
          const t0 = i / vSegs, t1 = (i + 1) / vSegs
          const r0 = radiusAt(t0), r1 = radiusAt(t1)
          meridians.push([
            toWorldPoint([r0 * Math.cos(a), r0 * Math.sin(a), wAt(t0)], axis),
            toWorldPoint([r1 * Math.cos(a), r1 * Math.sin(a), wAt(t1)], axis),
          ])
        }
      }
      this.staticGroup.add(buildLineSegments(meridians, center, drawingColors.hidden, 0.34))

      for (const frac of [0.25, 0.5, 0.75]) {
        const rad = radiusAt(frac)
        if (rad > 1e-4) this.staticGroup.add(buildPolyline(circleArc(rad, wAt(frac)), center, drawingColors.hidden, 0.24, !isCutaway))
      }

      this.staticGroup.add(buildPolyline([toWorldPoint([0, 0, 0], axis), toWorldPoint([0, 0, h], axis)], center, drawingColors.ink, 0.52, false, true))
      this.staticGroup.add(buildMarker(toWorldPoint([0, 0, 0], axis), center, drawingColors.ink, Math.max(0.04, radius * 0.018)))
      if (dsl.shape === 'cone') {
        const apex = toWorldPoint([0, 0, h], axis)
        this.staticGroup.add(buildMarker(apex, center, drawingColors.ink, Math.max(0.045, radius * 0.02)))
        const apexLabel = makeLabel('S', 'surface-point-label')
        const nudge = toWorldPoint([0, 0.14, 0.12], axis)
        apexLabel.position.set(...toScenePos([apex[0] + nudge[0], apex[1] + nudge[1], apex[2] + nudge[2]], center))
        this.staticGroup.add(apexLabel)
      }

      if (showSpheres) {
        this.staticGroup.add(buildSphereGuide(
          solved.inscribedSphere.center, solved.inscribedSphere.radius, axis, center, drawingColors.green, 'O_in', showCanvasLabels, forceInscribed,
        ))
        if ((dsl.showCircumscribedSphere || forceCircum) && dsl.shape !== 'sphere') {
          this.staticGroup.add(buildSphereGuide(
            solved.circumscribedSphere.center, solved.circumscribedSphere.radius, axis, center, drawingColors.indigo, 'O_out', showCanvasLabels, forceCircum,
          ))
        }
      }

      if ((mode === 'axial' || hl === 'axis_section') && showSpheres && solved.inscribedTangency) {
        const { center: spCenter, baseFoot, slantFoot, baseEdge, apexOrTop } = solved.inscribedTangency
        const markSize = Math.min(0.28, solved.inscribedSphere.radius * 0.28)
        this.staticGroup.add(buildPolyline([spCenter, slantFoot], center, drawingColors.green, 0.96))
        this.staticGroup.add(buildPolyline([spCenter, baseFoot], center, drawingColors.green, 0.92, false, true))
        this.staticGroup.add(buildPolyline([baseEdge, apexOrTop], center, drawingColors.ink, 0.85))
        this.staticGroup.add(buildRightAngleMark(slantFoot, spCenter, baseEdge, markSize, center, drawingColors.green))
        this.staticGroup.add(buildMarker(slantFoot, center, drawingColors.green, Math.max(0.04, radius * 0.02)))
        this.staticGroup.add(buildMarker(baseFoot, center, drawingColors.green, Math.max(0.036, radius * 0.017)))
        if (showCanvasLabels) {
          const tLabel = makeLabel('T', 'surface-point-label')
          const shift = toWorldPoint([0, 0.14, 0.08], axis)
          tLabel.position.set(...toScenePos([slantFoot[0] + shift[0], slantFoot[1] + shift[1], slantFoot[2] + shift[2]], center))
          this.staticGroup.add(tLabel)
        }
      }

      if (hl === 'axis_section' && solved.axialOutline.length >= 3) {
        const axialFill = buildFanFill(solved.axialOutline, center, drawingColors.amber, 0.22)
        if (axialFill) this.staticGroup.add(axialFill)
        this.staticGroup.add(buildPolyline(solved.axialOutline, center, drawingColors.amber, 0.98, true))
        this.staticGroup.add(buildPolyline([toWorldPoint([0, 0, 0], axis), toWorldPoint([0, 0, h], axis)], center, '#D94848', 0.95))
      }
    }

    const tiltKey = view.tiltDeg !== null ? view.tiltDeg.toFixed(2) : 'default'
    const dKey = `${view.id}|${mode}|${view.param.toFixed(4)}|${tiltKey}|${showCanvasLabels}`
    if (dKey !== this.dynamicKey) {
      this.dynamicKey = dKey
      this.clearChild(this.dynamicGroup)
      const contour = solved.section.contour
      if (contour.length >= 3) {
        const fill = buildFanFill(contour, center, drawingColors.blue, 0.28)
        if (fill) this.dynamicGroup.add(fill)
        this.dynamicGroup.add(buildPolyline(contour, center, drawingColors.amber, 0.96, true))
      } else if (contour.length === 1) {
        this.dynamicGroup.add(buildMarker(contour[0], center, drawingColors.amber, Math.max(0.05, radius * 0.02)))
      }
      if (showCanvasLabels) {
        const tag = makeLabel(`${solved.section.shape} · ${axis}=${solved.section.z0.toFixed(2)}`, 'surface-point-label')
        tag.position.set(...toScenePos(toWorldPoint([0, dsl.baseRadius * 0.72, solved.section.z0], axis), center))
        this.dynamicGroup.add(tag)
      }
    }

    this.updateAxes(solved.bounds, center, axes)
  }

  private updateGeneralRevolution(view: SurfaceViewState, dsl: GeneralRevolutionDSL, axes: boolean, showCanvasLabels: boolean) {
    const mode = view.sectionMode === 'axial' ? 'axial' : 'disk'
    const solved = solveGeneralRevolution(dsl, view.param, mode)
    const axis = solved.axis
    const center = toVec(solved.bounds.center)
    const dx = solved.bounds.max[0] - solved.bounds.min[0]
    const dy = solved.bounds.max[1] - solved.bounds.min[1]
    const dz = solved.bounds.max[2] - solved.bounds.min[2]
    const radius = Math.max(1.2, Math.hypot(dx, dy, dz) * 0.56)
    const floorY = Math.min(solved.bounds.min[2], 0) - center.z - 0.1
    this.framing = { center, radius, floorY }

    const hl = view.highlightPart
    const cutFrac = mode === 'axial'
      ? Math.max(0, Math.min(1, (view.param - dsl.parameter.min) / Math.max(1e-6, dsl.parameter.max - dsl.parameter.min)))
      : 0
    const sKey = `${view.id}|${view.gridMode}|${hl}|${mode === 'axial' ? cutFrac.toFixed(3) : 'closed'}|${showCanvasLabels}`
    if (sKey !== this.staticKey) {
      this.staticKey = sKey
      this.clearChild(this.staticGroup)

      const { uSteps, vSteps, outerPts, innerPts, indices, outerFnPts } = solved.mesh
      const cols = vSteps + 1
      const hasHole = Boolean(dsl.innerRadiusExpr)
      const isCutaway = cutFrac > 0.01
      const minVIdx = isCutaway ? Math.min(Math.floor(vSteps / 4), Math.round((cutFrac / 4) * vSteps)) : 0
      const maxVIdx = isCutaway ? Math.max(minVIdx + 1, vSteps - minVIdx) : vSteps

      if (!isCutaway) {
        this.staticGroup.add(buildIndexedSurface(outerPts, indices, center, drawingColors.blue, hl === 'profile' ? 0.16 : 0.28, 2))
        if (hasHole) {
          this.staticGroup.add(buildIndexedSurface(innerPts, indices, center, drawingColors.indigo, 0.20, 2))
          const ringAt = (arr: readonly Triple[], row: number) => Array.from({ length: vSteps }, (_, j) => arr[row * cols + j])
          this.staticGroup.add(buildAnnularCap(ringAt(outerPts, 0), ringAt(innerPts, 0), center, drawingColors.blue, 0.22, 2))
          this.staticGroup.add(buildAnnularCap(ringAt(outerPts, uSteps), ringAt(innerPts, uSteps), center, drawingColors.blue, 0.22, 2))
        }
      } else {
        const cutIndices: number[] = []
        for (let i = 0; i < uSteps; i++) {
          for (let j = minVIdx; j < maxVIdx; j++) {
            const a = i * cols + j, b = a + cols, c = b + 1, d = a + 1
            cutIndices.push(...(axis === 'y' ? [a, b, c, a, c, d] : [a, d, c, a, c, b]))
          }
        }
        this.staticGroup.add(buildIndexedSurface(outerPts, cutIndices, center, drawingColors.blue, hl === 'profile' ? 0.16 : 0.28, 2))
        if (hasHole) this.staticGroup.add(buildIndexedSurface(innerPts, cutIndices, center, drawingColors.indigo, 0.20, 2))
      }

      const endLoop = (row: number, arr: readonly Triple[]) => Array.from({ length: maxVIdx - minVIdx + 1 }, (_, k) => arr[row * cols + minVIdx + k])
      this.staticGroup.add(buildPolyline(endLoop(0, outerPts), center, drawingColors.ink, 0.72, !isCutaway))
      this.staticGroup.add(buildPolyline(endLoop(uSteps, outerPts), center, drawingColors.ink, 0.72, !isCutaway))

      const meridianCount = view.gridMode === 'cartesian' ? 12 : 8
      const meridians: [Triple, Triple][] = []
      for (let m = 0; m < meridianCount; m++) {
        const j = Math.floor(m * vSteps / meridianCount)
        if (j < minVIdx || j > maxVIdx) continue
        for (let i = 0; i < uSteps; i++) {
          meridians.push([outerPts[i * cols + j], outerPts[(i + 1) * cols + j]])
        }
      }
      if (isCutaway) {
        for (const edgeJ of [minVIdx, maxVIdx]) {
          for (let i = 0; i < uSteps; i++) meridians.push([outerPts[i * cols + edgeJ], outerPts[(i + 1) * cols + edgeJ]])
        }
      }
      this.staticGroup.add(buildLineSegments(meridians, center, drawingColors.hidden, 0.30))

      for (const frac of [0.25, 0.5, 0.75]) {
        const row = Math.round(frac * uSteps)
        this.staticGroup.add(buildPolyline(endLoop(row, outerPts), center, drawingColors.hidden, 0.22, !isCutaway))
      }

      this.staticGroup.add(buildPolyline([toWorldPoint([0, 0, solved.uMin], axis), toWorldPoint([0, 0, solved.uMax], axis)], center, drawingColors.ink, 0.55, false, true))
      this.staticGroup.add(buildPolyline(outerFnPts, center, hl === 'profile' ? drawingColors.amber : drawingColors.indigo, hl === 'profile' ? 0.98 : 0.72))
    }

    const dKey = `${view.id}|${mode}|${view.param.toFixed(4)}|${hl}|${showCanvasLabels}`
    if (dKey !== this.dynamicKey) {
      this.dynamicKey = dKey
      this.clearChild(this.dynamicGroup)
      if (mode === 'axial' || hl === 'axis_section') {
        for (const poly of solved.section.axialPolygons) {
          const fill = buildFanFill(poly, center, drawingColors.blue, 0.24)
          if (fill) this.dynamicGroup.add(fill)
          this.dynamicGroup.add(buildPolyline(poly, center, drawingColors.amber, 0.95, true))
        }
      }
      if (mode === 'disk') {
        const { outerContour, innerContour, u0 } = solved.section
        if (outerContour.length >= 3) {
          const fill = buildFanFill(outerContour, center, drawingColors.blue, 0.28)
          if (fill) this.dynamicGroup.add(fill)
          this.dynamicGroup.add(buildPolyline(outerContour, center, drawingColors.amber, 0.98, true))
        }
        if (innerContour.length >= 3) {
          this.dynamicGroup.add(buildPolyline(innerContour, center, '#D94848', 0.94, true))
        }
        const tag = makeLabel(`${axis} = ${u0.toFixed(2)}`, 'surface-point-label')
        tag.position.set(...toScenePos(toWorldPoint([0, solved.section.outerRadius * 0.75 + 0.12, u0], axis), center))
        this.dynamicGroup.add(tag)
      } else if (showCanvasLabels) {
        const uMid = (solved.uMin + solved.uMax) / 2
        const tag = makeLabel(`旋转母线`, 'surface-point-label')
        tag.position.set(...toScenePos(toWorldPoint([solved.section.outerRadius * 0.8 + 0.15, 0, uMid], axis), center))
        this.dynamicGroup.add(tag)
      }
    }

    this.updateAxes(solved.bounds, center, axes)
  }

  dispose() {
    this.clearChild(this.staticGroup)
    this.clearChild(this.dynamicGroup)
    this.clearChild(this.overlayGroup)
    this.clearChild(this.axesGroup)
    this.group.removeFromParent()
  }
}
