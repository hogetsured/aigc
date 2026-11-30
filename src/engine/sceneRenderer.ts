import * as THREE from 'three'
import { formatCanvasLabel, formatSubscripts, selectablePoints } from './studentConstruction.ts'
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { add, distance, lerp, mathToScene, relativeCoordinates, scale, sub } from './geometryEngine.ts'
import { formatExactCoordinateUnicode, recognizeExactValue } from './exactMath.ts'
import type { Vec3 } from './geometryEngine.ts'
import type { AuxiliaryLine, SceneModel } from './scenes.ts'
import { axisLayout } from './axisLayout.ts'
import { normalizePlane } from './planeHighlights.ts'

export const drawingColors = {
  ink: '#1E293B', hidden: '#64748B', blue: '#0284C7', amber: '#D97706', green: '#059669', indigo: '#4F5DB0', teal: '#0D9488',
}

export function constructionArrow(direction: THREE.Vector3, origin: THREE.Vector3, length: number, color: string, headLength: number, headWidth: number) {
  const arrow = new THREE.ArrowHelper(direction, origin, length, color, headLength, headWidth)
  for (const part of [arrow.line, arrow.cone]) {
    const materials = Array.isArray(part.material) ? part.material : [part.material]
    for (const material of materials) {
      material.transparent = true
      material.depthTest = false
      material.depthWrite = false
    }
    part.renderOrder = 9
  }
  return arrow
}

export function disposeObject(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>()
  root.traverse(object => {
    if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points || object instanceof THREE.Sprite) {
      if ('geometry' in object) geometries.add(object.geometry)
      ;(Array.isArray(object.material) ? object.material : [object.material]).forEach(material => materials.add(material))
    }
    if (object instanceof CSS2DObject) object.element.remove()
  })
  geometries.forEach(geometry => geometry.dispose())
  materials.forEach(material => material.dispose())
  root.removeFromParent()
}

export function createGlow(texture: THREE.Texture, color: string, size: number, opacity = 0.6) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, color, transparent: true, opacity, depthTest: false, depthWrite: false }))
  sprite.renderOrder = 5
  sprite.scale.setScalar(size)
  return sprite
}
function makeLabel(text: string, className = '') {
  const element = document.createElement('span')
  element.className = `vertex-label ${className}`
  element.textContent = text
  return new CSS2DObject(element)
}
function geometry(capacity: number) {
  const result = new THREE.BufferGeometry()
  result.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 3), 3))
  result.setDrawRange(0, 0)
  return result
}
function updatePositions(geo: THREE.BufferGeometry, points: readonly Vec3[], center: Vec3) {
  const positions = geo.getAttribute('position') as THREE.BufferAttribute
  points.forEach((point, i) => positions.setXYZ(i, ...mathToScene(point, center)))
  positions.needsUpdate = true
  geo.setDrawRange(0, points.length)
  geo.computeBoundingSphere()
}
function updatePolygon(geo: THREE.BufferGeometry, points: readonly Vec3[], center: Vec3) {
  const triangles = points.slice(1, -1).flatMap((point, i) => [points[0], point, points[i + 2]])
  updatePositions(geo, triangles, center)
}
function makeLine(points: readonly Vec3[], center: Vec3, color: string, opacity: number, dashed = false) {
  const geo = geometry(points.length)
  updatePositions(geo, points, center)
  const material = dashed
    ? new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: 0.07, gapSize: 0.045, depthTest: false, depthWrite: false })
    : new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false })
  const line = new THREE.Line(geo, material)
  if (dashed) line.computeLineDistances()
  return line
}
function updateLine(line: THREE.Line, points: readonly Vec3[], center: Vec3) {
  updatePositions(line.geometry, points, center)
  if (line.material instanceof THREE.LineDashedMaterial) {
    const distances = line.geometry.getAttribute('lineDistance') as THREE.BufferAttribute
    let total = 0
    points.forEach((point, i) => { if (i) total += distance(points[i - 1], point); distances.setX(i, total) })
    distances.needsUpdate = true
  }
}

/** Use CSS-pixel widths through both the DPR-sized offscreen target and direct rendering. */
function screenLine(positions: LineSegmentsGeometry, options: ConstructorParameters<typeof LineMaterial>[0]) {
  const line = new LineSegments2(positions, new LineMaterial({ transparent: true, depthWrite: false, alphaToCoverage: true, ...options }))
  const viewport = new THREE.Vector4()
  const width = line.material.linewidth
  line.onBeforeRender = renderer => {
    renderer.getCurrentViewport(viewport)
    line.material.resolution.set(viewport.z, viewport.w)
    line.material.linewidth = width * renderer.getPixelRatio()
  }
  return line
}

function segmentGeometry(count: number) {
  return new LineSegmentsGeometry().setPositions(new Float32Array(count * 6))
}
function updateSegments(geometry: LineSegmentsGeometry, count: number, endpoints: (index: number) => readonly [Vec3, Vec3], center: Vec3) {
  const start = geometry.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute
  const end = geometry.getAttribute('instanceEnd') as THREE.InterleavedBufferAttribute
  const dashStart = geometry.getAttribute('instanceDistanceStart') as THREE.InterleavedBufferAttribute | undefined
  const dashEnd = geometry.getAttribute('instanceDistanceEnd') as THREE.InterleavedBufferAttribute | undefined
  for (let i = 0; i < start.count; i++) {
    const [a, b] = endpoints(Math.min(i, count - 1))
    start.setXYZ(i, ...mathToScene(a, center))
    end.setXYZ(i, ...mathToScene(b, center))
    dashEnd?.setX(i, distance(a, b))
  }
  start.data.needsUpdate = true
  if (dashStart) dashStart.data.needsUpdate = true
  geometry.instanceCount = count
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
}
function updateOutline(outline: LineSegments2, points: readonly Vec3[], center: Vec3) {
  updateSegments(outline.geometry, points.length, i => [points[i], points[(i + 1) % points.length]], center)
}

interface PointVisual { mesh: THREE.Mesh; halo: THREE.Sprite; label: CSS2DObject; nameElement: HTMLSpanElement; coordinateElement: HTMLSpanElement; baseSize: number }
interface CustomPlaneVisual {
  names: readonly string[]
  fill: THREE.Mesh
  outline: LineSegments2
  label: CSS2DObject
}

export class MathSceneVisual {
  readonly group = new THREE.Group()
  private model: SceneModel
  private points = new Map<string, PointVisual>()
  private edges: LineSegmentsGeometry
  private faces: { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; names: readonly string[]; outline: LineSegments2 }[] = []
  private customPlaneGroup = new THREE.Group()
  private customPlanes: CustomPlaneVisual[] = []
  private highlightedCustomPlanes: readonly (readonly string[])[] | undefined
  private sectionMesh: THREE.Mesh | null = null
  private sectionOutline: LineSegments2 | null = null
  private sectionDots: THREE.Mesh[] = []
  private axes = new THREE.Group()
  private axisParts: { stem: THREE.Mesh; tip: THREE.Mesh; label: CSS2DObject }[] = []
  private foldLines: THREE.Line[] = []
  private foldSector: THREE.Mesh | null = null
  private featureLines: THREE.Line[] = []
  private angleLabel: CSS2DObject | null = null
  private sphereMesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial> | null = null
  private sphereRings: THREE.Line[] = []
  private sphereEquator: THREE.Line | null = null
  private baseCircle: THREE.Line | null = null
  private triangleLine: THREE.Line | null = null
  private rightAngle: THREE.Line | null = null
  private completion = new THREE.Group()
  private completionLines: { line: THREE.Line; names: readonly [string, string] }[] = []
  private lastModel: SceneModel | null = null

  constructor(model: SceneModel, texture: THREE.Texture) {
    this.model = model
    // Write only the nearest face depth. Both edge passes then use the same segment positions.
    const depthMaterial = new THREE.MeshBasicMaterial({
      colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    })
    for (const names of model.polyhedron.faces) {
      const shape = geometry((names.length - 2) * 3)
      const depth = new THREE.Mesh(shape, depthMaterial)
      depth.renderOrder = -2
      const mesh = new THREE.Mesh(shape, new THREE.MeshBasicMaterial({
        color: '#FFFFFF', transparent: true, opacity: 0.08, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false,
      }))
      mesh.renderOrder = 1
      const outline = screenLine(segmentGeometry(names.length), { color: drawingColors.blue, linewidth: 2.5, opacity: .92, depthTest: false })
      outline.renderOrder = 6
      this.group.add(depth, mesh, outline)
      this.faces.push({ mesh, names, outline })
    }
    this.edges = segmentGeometry(model.polyhedron.edges.length)
    const visibleEdges = screenLine(this.edges, { color: drawingColors.ink, linewidth: 2.05 })
    const hiddenEdges = screenLine(this.edges, {
      color: drawingColors.hidden, linewidth: 1.25, opacity: 0.72, dashed: true,
      dashSize: 0.051, gapSize: 0.037, depthFunc: THREE.GreaterDepth,
    }).computeLineDistances()
    hiddenEdges.renderOrder = 4
    visibleEdges.renderOrder = 5
    this.group.add(hiddenEdges, visibleEdges)
    this.group.add(this.customPlaneGroup)
    const pointGeometry = new THREE.SphereGeometry(0.023, 16, 12)
    for (const name of Object.keys(model.points)) {
      const moving = model.movingNames.includes(name), known = ['M', 'N', 'O1', 'H'].includes(name) || model.custom?.circumsphere?.center === model.points[name]
      const color = moving ? drawingColors.amber : known ? drawingColors.blue : drawingColors.ink
      const material = moving
        ? new THREE.MeshPhysicalMaterial({ color, roughness: 0.31, clearcoat: 0.65, emissive: '#D97706', emissiveIntensity: 0.12 })
        : new THREE.MeshBasicMaterial({ color })
      material.transparent = true
      material.depthWrite = false
      material.depthTest = false
      const mesh = new THREE.Mesh(pointGeometry, material)
      mesh.renderOrder = 7
      const halo = createGlow(texture, moving ? '#F4AA48' : drawingColors.blue, moving ? 0.28 : 0.16, moving ? 0.25 : 0)
      const label = makeLabel('', `math-point-label ${moving ? 'vertex-label-amber' : known ? 'vertex-label-indigo' : ''}`)
      const nameElement = document.createElement('span'), coordinateElement = document.createElement('span')
      nameElement.className = 'point-name'
      coordinateElement.className = 'point-coordinate'
      nameElement.textContent = formatSubscripts(name)
      label.element.append(nameElement, coordinateElement)
      this.points.set(name, { mesh, halo, label, nameElement, coordinateElement, baseSize: moving ? 1.4 : 1 })
      this.group.add(mesh, halo, label)
    }

    const up = new THREE.Vector3(0, 1, 0)
    const stemShape = new THREE.CylinderGeometry(1, 1, 1, 12)
    const tipShape = new THREE.ConeGeometry(1, 1, 16)
    for (const { direction, color, name } of [
      { direction: new THREE.Vector3(0, 0, 1), color: '#A34552', name: 'x' },
      { direction: new THREE.Vector3(1, 0, 0), color: drawingColors.indigo, name: 'y' },
      { direction: new THREE.Vector3(0, 1, 0), color: drawingColors.blue, name: 'z' },
    ]) {
      const material = new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false })
      const stem = new THREE.Mesh(stemShape, material), tip = new THREE.Mesh(tipShape, material)
      const label = makeLabel(name, 'axis-label')
      label.element.style.color = color
      const axis = new THREE.Group()
      axis.quaternion.setFromUnitVectors(up, direction)
      stem.renderOrder = tip.renderOrder = 9
      axis.add(stem, tip, label)
      this.axes.add(axis)
      this.axisParts.push({ stem, tip, label })
    }
    this.group.add(this.axes)
    for (const definition of model.featureLines ?? []) {
      const line = makeLine([model.points[definition.from], model.points[definition.to]], model.center, definition.color === '#FBBF24' ? drawingColors.amber : definition.color ?? drawingColors.amber, 0.72)
      this.featureLines.push(line)
      this.group.add(line)
    }

    if (model.section) {
      const capacity = model.polyhedron.edges.length * 2
      this.sectionMesh = new THREE.Mesh(geometry(capacity * 3), new THREE.MeshBasicMaterial({ color: drawingColors.blue, transparent: true, opacity: 0.15, side: THREE.DoubleSide, forceSinglePass: true, depthTest: false, depthWrite: false }))
      this.sectionMesh.renderOrder = 2
      this.sectionOutline = screenLine(segmentGeometry(capacity), { color: drawingColors.blue, linewidth: 2.4, depthTest: false })
      this.sectionOutline.renderOrder = 6
      this.group.add(this.sectionMesh, this.sectionOutline)
      for (let i = 0; i < capacity; i++) {
        const dot = new THREE.Mesh(new THREE.SphereGeometry(0.021, 10, 8), new THREE.MeshBasicMaterial({ color: drawingColors.blue, transparent: true, depthTest: false, depthWrite: false }))
        dot.renderOrder = 6
        this.sectionDots.push(dot)
        this.group.add(dot)
      }
    }
    if (model.folding) {
      if (!model.movingDihedral) for (const path of Object.values(model.folding.trajectories)) this.group.add(makeLine(path, model.center, drawingColors.indigo, 0.45, true))
      const fold = model.folding
      this.group.add(makeLine(fold.hinge, model.center, drawingColors.blue, 0.9))
      this.foldLines = [makeLine([fold.arms[0], fold.hingeMidpoint, fold.arms[1]], model.center, drawingColors.amber, 0.95), makeLine(fold.angleArc, model.center, drawingColors.blue, 1)]
      this.angleLabel = makeLabel('θ', 'construction-label')
      this.foldSector = new THREE.Mesh(geometry(fold.angleArc.length * 3), new THREE.MeshBasicMaterial({color:drawingColors.blue,transparent:true,opacity:0.12,side:THREE.DoubleSide,forceSinglePass:true,depthTest:false,depthWrite:false}))
      this.group.add(...this.foldLines, this.angleLabel, this.foldSector)
    }
    if (model.sphere) {
      const sphere = model.sphere
      this.sphereMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), new THREE.MeshBasicMaterial({ color: drawingColors.blue, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false }))
      this.sphereMesh.position.set(...mathToScene(sphere.center, model.center))
      this.sphereRings = [...sphere.latitudeCircles, ...sphere.longitudeCircles].map(points => makeLine(points, model.center, drawingColors.blue, 0.13))
      const triangle = [...sphere.characteristicTriangle, sphere.characteristicTriangle[0]]
      this.sphereEquator = makeLine(sphere.equator, model.center, drawingColors.blue, 0.35)
      this.baseCircle = makeLine(sphere.baseCircle, model.center, drawingColors.indigo, 0.9)
      this.triangleLine = makeLine(triangle, model.center, drawingColors.amber, 0.9)
      this.rightAngle = makeLine([sphere.center,sphere.baseCenter,sphere.center],model.center,drawingColors.amber,0.8)
      this.group.add(this.sphereMesh, ...this.sphereRings, this.sphereEquator, this.baseCircle, this.triangleLine, this.rightAngle, this.completion)
      if (sphere.completionBox) for (const names of sphere.completionBox.edges) {
        const line = makeLine(names.map(name=>sphere.completionBox!.vertices[name]),model.center,drawingColors.blue,0.45,true)
        this.completionLines.push({line,names}); this.completion.add(line)
      }
    }
    this.update(model, false, new Set(), 0)
  }

  private updateCustomPlanes(model: SceneModel, references?: readonly (readonly string[])[]) {
    if (references !== this.highlightedCustomPlanes) {
      disposeObject(this.customPlaneGroup)
      this.customPlaneGroup.clear()
      this.group.add(this.customPlaneGroup)
      this.customPlanes = (references ?? []).map((names, i) => {
        const color = i % 2 === 0 ? drawingColors.teal : drawingColors.blue
        const fill = new THREE.Mesh(geometry((names.length - 2) * 3), new THREE.MeshBasicMaterial({
          color, transparent: true, opacity: .34, side: THREE.DoubleSide, forceSinglePass: true, depthTest: false, depthWrite: false,
        }))
        const outline = screenLine(segmentGeometry(names.length), { color, linewidth: 2.6, opacity: .95, depthTest: false })
        const label = makeLabel(`面 ${names.map(formatSubscripts).join('')}`, 'construction-label custom-highlight-plane-label')
        fill.renderOrder = 3
        outline.renderOrder = 6
        this.customPlaneGroup.add(fill, outline, label)
        return { names, fill, outline, label }
      })
      this.highlightedCustomPlanes = references
    } else if (model === this.lastModel) return
    if (!this.customPlanes.length) return
    const points = selectablePoints(model)
    for (const { names, fill, outline, label } of this.customPlanes) {
      let plane: ReturnType<typeof normalizePlane>
      try { plane = normalizePlane(names, points) }
      catch { fill.visible = outline.visible = label.visible = false; continue }
      const vertices = plane.names.map(name => points[name])
      const triangles = THREE.ShapeUtils.triangulateShape(plane.boundary.map(({ x, y }) => new THREE.Vector2(x, y)), [])
      updatePositions(fill.geometry, triangles.flatMap(triangle => triangle.map(index => vertices[index])), model.center)
      updateOutline(outline, vertices, model.center)
      label.position.set(...mathToScene(plane.centroid, model.center))
      fill.visible = outline.visible = label.visible = true
    }
  }

  update(model: SceneModel, axes: boolean, highlights: ReadonlySet<string>, now: number, completionVisible = false, showCanvasLabels = false, hoveredVertex: string | null = null, highlightedFaces: readonly string[] = [], highlightedCustomPlanes?: readonly (readonly string[])[]) {
    this.model = model
    this.updateCustomPlanes(model, highlightedCustomPlanes)
    if (model !== this.lastModel) {
      this.axes.position.set(...mathToScene(model.origin,model.center))
      const layout = axisLayout(Object.values(model.polyhedron.vertices), model.origin)
      this.axisParts.forEach(({ stem, tip, label }, i) => {
        const length = layout.lengths[i], head = .17 * layout.scale
        const shaft = length - head, width = .007 * layout.scale
        stem.scale.set(width, shaft, width)
        stem.position.y = shaft / 2
        tip.scale.set(.043 * layout.scale, head, .043 * layout.scale)
        tip.position.y = length - head / 2
        label.position.y = length + .22 * layout.scale
      })
      const labelGroups: string[][] = []
      for (const name of this.points.keys()) {
        const group = labelGroups.find(names => distance(model.points[names[0]], model.points[name]) < 1e-8)
        if (group) group.push(name)
        else labelGroups.push([name])
      }
      for (const names of labelGroups) {
        const primary = names.find(name => model.movingNames.includes(name)) ?? names[0]
        for (const name of names) this.points.get(name)!.label.visible = name === primary
        this.points.get(primary)!.nameElement.textContent = [primary, ...names.filter(name => name !== primary)].map(formatSubscripts).join(' = ')
      }
      for (const [name, visual] of this.points) {
        const point = model.points[name]
        const position = new THREE.Vector3(...mathToScene(point, model.center))
        visual.mesh.position.copy(position)
        visual.halo.position.copy(position)
        const radial = position.clone().normalize().multiplyScalar(0.15)
        if (model.movingNames.includes(name)) radial.set(0.18, 0.13, 0)
        visual.label.position.copy(position).add(radial)
        visual.coordinateElement.textContent = formatExactCoordinateUnicode(relativeCoordinates(point, model.origin))
      }
      const edges = model.polyhedron.edges
      updateSegments(this.edges, edges.length, i => [model.points[edges[i][0]], model.points[edges[i][1]]], model.center)
      for (const { mesh, names, outline } of this.faces) {
        const points = names.map(name => model.points[name])
        updatePolygon(mesh.geometry, points, model.center)
        updateOutline(outline, points, model.center)
      }
      this.featureLines.forEach((line,i)=>{const definition=model.featureLines![i];updateLine(line,[model.points[definition.from],model.points[definition.to]],model.center)})
      if (model.section && this.sectionMesh && this.sectionOutline) {
        const points = model.section.vertices.map(vertex => vertex.point)
        updatePolygon(this.sectionMesh.geometry, points, model.center)
        this.sectionOutline.visible = points.length > 1
        if (points.length > 1) updateSegments(this.sectionOutline.geometry, points.length, i => [points[i], points[(i + 1) % points.length]], model.center)
        this.sectionDots.forEach((dot, i) => { dot.visible = i < points.length; if (dot.visible) dot.position.set(...mathToScene(points[i], model.center)) })
      }
      if (model.folding && this.angleLabel) {
        const fold = model.movingDihedral ? model.movingDihedral.angle : model.folding
        for (const object of [...this.foldLines, this.angleLabel, this.foldSector]) if (object) object.visible = Boolean(fold)
        if (fold) {
          updatePositions(this.foldLines[0].geometry, [fold.arms[0], fold.hingeMidpoint, fold.arms[1]], model.center)
          updatePositions(this.foldLines[1].geometry, fold.angleArc, model.center)
          if (this.foldSector) updatePolygon(this.foldSector.geometry,[fold.hingeMidpoint,...fold.angleArc],model.center)
          const middle = fold.angleArc[Math.floor(fold.angleArc.length / 2)]
          this.angleLabel.position.set(...mathToScene(add(middle, scale(sub(middle, fold.hingeMidpoint), 0.65)), model.center))
          const angle = recognizeExactValue(fold.dihedralDegrees, { unit: '°' })
          const angleReading = angle.exact ? `= ${angle.unicode}` : `≈ ${fold.dihedralDegrees.toFixed(1)}°`
          this.angleLabel.element.textContent = `${model.movingDihedral?.label ?? 'θ'} ${angleReading}`
        }
      }
      if (this.sphereMesh) {
        const sphere = model.sphere!
        this.sphereMesh.position.set(...mathToScene(sphere.center,model.center)); this.sphereMesh.scale.setScalar(sphere.radius)
        this.sphereMesh.material.opacity = model.sphereOpacity ?? 0.015 + model.value * 0.09
        const circles=[...sphere.latitudeCircles,...sphere.longitudeCircles]
        this.sphereRings.forEach((ring,i) => { updateLine(ring,circles[i],model.center); (ring.material as THREE.LineBasicMaterial).opacity = 0.15 })
        updateLine(this.sphereEquator!,sphere.equator,model.center)
        updateLine(this.baseCircle!,sphere.baseCircle,model.center)
        updateLine(this.triangleLine!,[...sphere.characteristicTriangle,sphere.characteristicTriangle[0]],model.center)
        const [o,o1,a]=sphere.characteristicTriangle
        const leg1=new THREE.Vector3(...mathToScene(sub(o,o1))).normalize().multiplyScalar(0.12),leg2=new THREE.Vector3(...mathToScene(sub(a,o1))).normalize().multiplyScalar(0.12),corner=new THREE.Vector3(...mathToScene(o1,model.center))
        this.rightAngle!.visible=distance(o,o1)>1e-8
        this.rightAngle!.geometry.getAttribute('position').setXYZ(0,...corner.clone().add(leg1).toArray())
        this.rightAngle!.geometry.getAttribute('position').setXYZ(1,...corner.clone().add(leg1).add(leg2).toArray())
        this.rightAngle!.geometry.getAttribute('position').setXYZ(2,...corner.clone().add(leg2).toArray())
        this.rightAngle!.geometry.getAttribute('position').needsUpdate=true; this.rightAngle!.geometry.computeBoundingSphere()
        if (sphere.completionBox) this.completionLines.forEach(({line,names})=>updateLine(line,names.map(name=>sphere.completionBox!.vertices[name]),model.center))
      }
      this.lastModel = model
    }
    this.axes.visible = axes
    this.completion.visible = completionVisible
    for (const { mesh, names, outline } of this.faces) {
      const highlighted = highlightedFaces.includes(names.join(''))
      mesh.material.color.set(highlighted ? drawingColors.blue : '#FFFFFF')
      mesh.material.opacity = highlighted ? .36 : .08
      mesh.material.depthTest = !highlighted
      mesh.renderOrder = highlighted ? 3 : 1
      mesh.visible = true
      outline.visible = highlighted
    }
    const hoverPoint = hoveredVertex ? model.points[hoveredVertex] : undefined
    this.points.forEach((visual, name) => {
      if (name === 'T' && model.sphere?.completionBox) visual.mesh.visible = visual.halo.visible = visual.label.visible = completionVisible
      const hoverCoordinate = axes && !showCanvasLabels && !!hoverPoint && visual.label.visible && distance(hoverPoint, model.points[name]) < 1e-8
      visual.coordinateElement.hidden = !axes || !(showCanvasLabels || hoverCoordinate)
      visual.label.element.classList.toggle('hover-coordinate', hoverCoordinate)
      const highlighted = highlights.has(name)
      const pulse = highlighted ? 1.3 + Math.sin(now * 0.004) * 0.12 : 1
      visual.mesh.scale.setScalar(visual.baseSize * pulse)
      visual.halo.material.opacity = highlighted ? 0.4 + Math.sin(now * 0.004) * 0.08 : model.movingNames.includes(name) ? 0.25 : 0
      visual.label.element.classList.toggle('is-highlighted', highlighted)
    })
  }

  resolvePoint(point: string | Vec3) {
    if (typeof point !== 'string') return point
    const found = selectablePoints(this.model)[point]
    if (!found) throw new Error(`导播指令引用未知点：${point}`)
    return found
  }
  dispose() { disposeObject(this.group) }
}

export class AuxiliaryVisual {
  readonly group = new THREE.Group()
  private entries: { definition: AuxiliaryLine; line: LineSegments2; glow: THREE.Mesh; label: CSS2DObject; endpoints: THREE.Group[] }[] = []
  constructor(definitions: readonly AuxiliaryLine[]) {
    const markerShape = new THREE.SphereGeometry(1, 12, 8)
    for (const definition of definitions) {
      const color = definition.color === '#FBBF24' ? drawingColors.amber : definition.color ?? drawingColors.blue
      const line = screenLine(segmentGeometry(1), { color, linewidth: 2.2, dashed: true, dashSize: .075, gapSize: .045, opacity: .98, depthTest: false }).computeLineDistances()
      line.renderOrder = 8
      const glow = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, 1, 8), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: .22, depthWrite: false, depthTest: false }))
      glow.renderOrder = 7
      const label = makeLabel(formatCanvasLabel(definition.label ?? ''), 'construction-label')
      const endpoints = [0, 1].map(() => {
        const marker = new THREE.Group()
        const rim = new THREE.Mesh(markerShape, new THREE.MeshBasicMaterial({ color: '#FFFFFF', transparent: true, depthWrite: false, depthTest: false }))
        const dot = new THREE.Mesh(markerShape, new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, depthTest: false }))
        rim.scale.setScalar(.032)
        dot.scale.setScalar(.023)
        rim.renderOrder = 8
        dot.renderOrder = 9
        marker.add(rim, dot)
        return marker
      })
      this.entries.push({ definition, line, glow, label, endpoints })
      this.group.add(line, glow, label, ...endpoints)
    }
    if (!definitions.length) markerShape.dispose()
  }
  update(visual: MathSceneVisual, center: Vec3, elapsed: number) {
    this.entries.forEach(({ definition, line, glow, label, endpoints }, i) => {
      const fraction = THREE.MathUtils.clamp((elapsed - i * 240) / 650, 0, 1)
      let a: Vec3, target: Vec3
      try { a = visual.resolvePoint(definition.from); target = visual.resolvePoint(definition.to) }
      catch { line.visible = glow.visible = label.visible = endpoints[0].visible = endpoints[1].visible = false; return }
      const b = lerp(a, target, 1 - (1 - fraction) ** 3)
      line.visible = glow.visible = endpoints[0].visible = fraction > 0
      endpoints[1].visible = fraction >= 1
      label.visible = fraction >= 1 && Boolean(definition.label)
      updateSegments(line.geometry, 1, () => [a, b], center)
      const from = new THREE.Vector3(...mathToScene(a, center)), to = new THREE.Vector3(...mathToScene(b, center)), direction = to.clone().sub(from)
      endpoints[0].position.copy(from)
      endpoints[1].position.copy(to)
      glow.position.copy(from).add(to).multiplyScalar(0.5)
      glow.scale.y = direction.length()
      if (direction.lengthSq()) glow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize())
      label.position.copy(from).lerp(to, 0.5).add(new THREE.Vector3(0, 0.13, 0))
      if (definition.labelOffset) label.position.add(new THREE.Vector3(...mathToScene(definition.labelOffset)))
    })
  }
  dispose() { disposeObject(this.group) }
}
