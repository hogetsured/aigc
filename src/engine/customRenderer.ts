import * as THREE from 'three'
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js'
import { add, dot, mathToScene, norm, orthogonalBasis, scale, sub } from './geometryEngine.ts'
import type { Vec3 } from './geometryEngine.ts'
import { constructionArrow, disposeObject, drawingColors } from './sceneRenderer.ts'
import { formatSubscripts } from './studentConstruction.ts'
import type { StudentNormalOverlay } from './normalCheck.ts'
import type { SceneModel } from './scenes.ts'

type PlaneVisual = {
  key: 'plane1' | 'plane2'; mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; label: CSS2DObject
  outline: THREE.LineLoop; arrow: THREE.ArrowHelper; normalLabel: CSS2DObject
}

export class CustomPolyhedronVisual {
  readonly group = new THREE.Group()
  private id = ''
  private targetLines: { endpoints: [string, string]; meshes: THREE.Mesh[]; label: CSS2DObject }[] = []
  private targetPoint: CSS2DObject | null = null
  private hingeLabel: CSS2DObject | null = null
  private volumeMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null = null
  private volumeEdges: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial> | null = null
  private lastModel: SceneModel | null = null
  private planes: PlaneVisual[] = []
  private studentNormalGroup = new THREE.Group()
  private studentNormalKey = ''

  constructor() {
    this.group.add(this.studentNormalGroup)
  }
  private label(text: string, point: Vec3, center: Vec3, color: string) {
    const element = document.createElement('span'); element.className = 'construction-label'; element.textContent = text; element.style.color = color
    const label = new CSS2DObject(element); label.position.set(...mathToScene(point, center)); return label
  }
  private makeLine(color: string) {
    return [[.011, .95], [.035, .12]].map(([radius, opacity]) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1, 12), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthTest: false }))
      mesh.renderOrder = 10
      this.group.add(mesh)
      return mesh
    })
  }
  private updateLine(meshes: THREE.Mesh[], from: Vec3, to: Vec3, center: Vec3) {
    const a = new THREE.Vector3(...mathToScene(from, center))
    const b = new THREE.Vector3(...mathToScene(to, center))
    const direction = b.clone().sub(a), length = direction.length()
    const midpoint = a.lerp(b, .5)
    const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize())
    for (const mesh of meshes) {
      mesh.visible = length > 1e-8
      mesh.position.copy(midpoint)
      mesh.scale.y = length
      mesh.quaternion.copy(rotation)
    }
  }
  private updatePlane(visual: PlaneVisual, model: SceneModel) {
    const plane = model.custom?.[visual.key]
    if (!plane) return
    const { points, centroid, unitNormal } = plane
    const { u, v } = orthogonalBasis(unitNormal)
    const angle = (point: Vec3) => { const relative = sub(point, centroid); return Math.atan2(dot(relative, v), dot(relative, u)) }
    const ordered = [...points].sort((a, b) => angle(a) - angle(b)).map(p => new THREE.Vector3(...mathToScene(p, model.center)))
    const triangles = ordered.slice(1, -1).flatMap((point, i) => [ordered[0], point, ordered[i + 2]])
    visual.mesh.geometry.setFromPoints(triangles).computeBoundingSphere()
    visual.outline.geometry.setFromPoints(ordered).computeBoundingSphere()

    const radius = Math.max(...points.map(point => norm(sub(point, centroid))))
    const awayFromOrigin = sub(centroid, model.origin), normalSide = dot(unitNormal, awayFromOrigin)
    const outward = Math.abs(normalSide) > radius * 1e-6 ? normalSide : dot(unitNormal, sub(centroid, model.center))
    const hinge = model.custom?.intersection
    const alongPlane = hinge ? scale(sub(centroid, scale(add(hinge.from, hinge.to), .5)), .5) : scale(awayFromOrigin, .08)
    const normalOffset = scale(unitNormal, Math.sign(outward || 1) * radius * .2)
    visual.label.position.set(...mathToScene(add(add(centroid, alongPlane), normalOffset), model.center))
    visual.arrow.position.set(...mathToScene(centroid, model.center))
    visual.arrow.setDirection(new THREE.Vector3(...mathToScene(unitNormal)).normalize())
    visual.normalLabel.position.set(...mathToScene(add(centroid, scale(unitNormal, 1.28)), model.center))
  }
  update(
    model: SceneModel,
    showNormals: boolean,
    highlighted: readonly ('plane1' | 'plane2')[] | null,
    showLabels: boolean,
    dimForExternalHighlight: boolean,
    studentNormal?: StudentNormalOverlay | null,
  ) {
    if (model.id !== this.id) {
      for (const child of [...this.group.children]) {
        if (child !== this.studentNormalGroup) disposeObject(child)
      }
      this.planes = []; this.targetLines = []; this.targetPoint = null; this.hingeLabel = null; this.volumeMesh = null; this.volumeEdges = null; this.id = model.id
      const result = model.custom
      if (result) {
        const hinge = result.intersection
        const hingeCenter = hinge ? scale(add(hinge.from, hinge.to), .5) : null
        for (const key of ['plane1', 'plane2'] as const) {
          const p = result[key]; if (!p) continue
          const color = key === 'plane1' ? drawingColors.blue : drawingColors.amber
          const tint = new THREE.Color(color).lerp(new THREE.Color('#FFFFFF'), .30)
          const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity: .26, side: THREE.DoubleSide, forceSinglePass: true, depthTest: false, depthWrite: false })); mesh.renderOrder = 3
          const outline = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, transparent: true, opacity: .83, depthTest: false, depthWrite: false })); outline.renderOrder = 4
          const label = this.label(formatSubscripts(p.label), p.centroid, model.center, color)
          label.element.classList.add('custom-plane-label', key)
          label.renderOrder = -1
          const arrow = constructionArrow(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 1.15, drawingColors.amber, .13, .065)
          const normalLabel = this.label(key === 'plane1' ? 'n₁' : 'n₂', p.centroid, model.center, drawingColors.amber)
          normalLabel.element.classList.add('normal-label')
          normalLabel.renderOrder = -1
          this.planes.push({ key, mesh, label, outline, arrow, normalLabel })
          this.group.add(mesh, outline, label, arrow, normalLabel)
        }
        if (hinge && hingeCenter) {
          this.updateLine(this.makeLine(drawingColors.blue), hinge.from, hinge.to, model.center)
          this.hingeLabel = this.label(`公共棱 ${formatSubscripts(hinge.names.join(''))}`, hingeCenter, model.center, drawingColors.blue)
          this.group.add(this.hingeLabel)
        }
        for (const line of [model.customTargets?.line, model.customTargets?.line2]) {
          if (!line) continue
          const label = this.label(formatSubscripts(line.join('')), model.points[line[0]], model.center, drawingColors.amber)
          label.element.classList.add('custom-line-label')
          this.group.add(label)
          this.targetLines.push({ endpoints: line, meshes: this.makeLine('#FBBF24'), label })
        }
        if (model.customTargets?.point) {
          const point = model.points[model.customTargets.point]
          this.targetPoint = this.label(`目标点 ${formatSubscripts(model.customTargets.point)}`, add(point, { x: 0, y: 0, z: .2 }), model.center, drawingColors.amber)
          this.group.add(this.targetPoint)
        }
        if (result.taskType === 'volume' && result.volumeVertices?.length === 4) {
          const tint = new THREE.Color(drawingColors.blue).lerp(new THREE.Color('#FFFFFF'), .35)
          this.volumeMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity: .18, side: THREE.DoubleSide, forceSinglePass: true, depthTest: false, depthWrite: false }))
          this.volumeMesh.renderOrder = 2
          this.volumeEdges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: drawingColors.blue, transparent: true, opacity: .78, depthTest: false, depthWrite: false }))
          this.volumeEdges.renderOrder = 3
          this.group.add(this.volumeMesh, this.volumeEdges)
        }
      }
    }
    if (model !== this.lastModel) {
      for (const plane of this.planes) this.updatePlane(plane, model)
      for (const { endpoints: [from, to], meshes, label } of this.targetLines) {
        const a = model.points[from], b = model.points[to]
        this.updateLine(meshes, a, b, model.center)
        label.position.set(...mathToScene(scale(add(a, b), .5), model.center)).y += .08
      }
      const point = model.customTargets?.point
      if (point && this.targetPoint) this.targetPoint.position.set(...mathToScene(add(model.points[point], { x: 0, y: 0, z: .2 }), model.center))
      const volNames = model.custom?.volumeVertices
      if (this.volumeMesh && this.volumeEdges && volNames?.length === 4) {
        const pts = volNames.map(n => new THREE.Vector3(...mathToScene(model.points[n], model.center)))
        const [a, b, c, d] = pts
        this.volumeMesh.geometry.setFromPoints([a, b, c, a, b, d, a, c, d, b, c, d]).computeBoundingSphere()
        this.volumeEdges.geometry.setFromPoints([a, b, a, c, a, d, b, c, b, d, c, d]).computeBoundingSphere()
      }
      this.lastModel = model
    }
    if (this.hingeLabel) this.hingeLabel.visible = showLabels
    if (this.targetPoint) this.targetPoint.visible = showLabels
    for (const { meshes, label } of this.targetLines) label.visible = showLabels && meshes[0].visible
    for (const p of this.planes) {
      const active = highlighted === null || highlighted.includes(p.key)
      const emphasized = active && !dimForExternalHighlight
      p.mesh.material.opacity = dimForExternalHighlight ? .05 : active ? .26 : .035
      p.outline.visible = emphasized
      p.label.visible = showLabels && emphasized
      p.arrow.visible = p.normalLabel.visible = showNormals && active
    }

    const snKey = studentNormal
      ? `${model.id}|${studentNormal.planeId}|${studentNormal.matched}|${studentNormal.unitDirection.x.toFixed(4)},${studentNormal.unitDirection.y.toFixed(4)},${studentNormal.unitDirection.z.toFixed(4)}|${studentNormal.label}`
      : 'none'
    if (snKey !== this.studentNormalKey) {
      this.studentNormalKey = snKey
      while (this.studentNormalGroup.children.length) disposeObject(this.studentNormalGroup.children[0])
      if (studentNormal) {
        const color = studentNormal.matched ? drawingColors.green : '#DC2626'
        const originPos = new THREE.Vector3(...mathToScene(studentNormal.centroid, model.center))
        const dir = new THREE.Vector3(...mathToScene(studentNormal.unitDirection)).normalize()
        const arrow = constructionArrow(dir, originPos, 1.32, color, 0.16, 0.08)
        const label = this.label(studentNormal.label, add(studentNormal.centroid, scale(studentNormal.unitDirection, 1.48)), model.center, color)
        label.element.classList.add('normal-label')
        label.renderOrder = -1
        this.studentNormalGroup.add(arrow, label)
      }
    }
  }
  dispose() { disposeObject(this.group) }
}
