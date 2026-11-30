import * as THREE from 'three'
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js'
import { mathToScene } from './geometryEngine.ts'
import { disposeObject, drawingColors } from './sceneRenderer.ts'
import { evaluateStudentLine, formatPointDisplay, selectablePoints } from './studentConstruction.ts'
import type { StudentLine } from './studentConstruction.ts'
import type { SceneModel } from './scenes.ts'

export class StudentConstructionVisual {
  readonly group = new THREE.Group()
  private hits = new Map<string, THREE.Mesh>()
  private dots = new Map<string, THREE.Mesh>()
  private labels = new Map<string, CSS2DObject>()
  private lines = new Map<number, THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial | THREE.LineDashedMaterial>>()
  private hoverRing = new THREE.Mesh(new THREE.RingGeometry(.075, .09, 48), new THREE.MeshBasicMaterial({ color: drawingColors.green, transparent: true, opacity: .9, depthTest: false, depthWrite: false, side: THREE.DoubleSide }))
  private selectedRing = new THREE.Mesh(new THREE.RingGeometry(.085, .105, 48), new THREE.MeshBasicMaterial({ color: drawingColors.blue, transparent: true, opacity: .9, depthTest: false, depthWrite: false, side: THREE.DoubleSide }))
  private lastModel: SceneModel | null = null
  private lastLines: readonly StudentLine[] | null = null
  constructor() { this.group.add(this.hoverRing, this.selectedRing); this.hoverRing.renderOrder = this.selectedRing.renderOrder = 20 }
  pick(raycaster: THREE.Raycaster, vertices?: SceneModel['polyhedron']['vertices']): string | null {
    const candidates = [...this.hits].flatMap(([name, mesh]) => (vertices ? Object.hasOwn(vertices, name) : mesh.visible) ? [mesh] : [])
    const hit = raycaster.intersectObjects(candidates, false)[0]
    return hit ? hit.object.userData.pointName as string : null
  }
  update(model: SceneModel, camera: THREE.PerspectiveCamera, height: number, enabled: boolean, lines: readonly StudentLine[], hover: string | null, selected: string | null, highlights: ReadonlySet<string>, completionVisible: boolean) {
    const points = selectablePoints(model)
    const unique: string[] = []
    for (const n of [...model.movingNames, ...Object.keys(points)]) {
      if (!points[n] || unique.includes(n) || n === 'T' && !completionVisible || unique.some(other => new THREE.Vector3(...mathToScene(points[n], model.center)).distanceTo(new THREE.Vector3(...mathToScene(points[other], model.center))) < 1e-8)) continue
      unique.push(n)
    }
    for (const [n, mesh] of this.hits) if (!unique.includes(n)) { this.group.remove(mesh); disposeObject(mesh); this.hits.delete(n); const dot = this.dots.get(n); if (dot) { this.group.remove(dot); disposeObject(dot); this.dots.delete(n) }; const label = this.labels.get(n); if (label) { label.element.remove(); this.group.remove(label); this.labels.delete(n) } }
    for (const n of unique) {
      let hit = this.hits.get(n)
      if (!hit) {
        hit = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })); hit.userData.pointName = n; this.hits.set(n, hit); this.group.add(hit)
        if (!Object.hasOwn(model.points, n)) {
          const dot = new THREE.Mesh(new THREE.SphereGeometry(.022, 12, 8), new THREE.MeshBasicMaterial({ color: drawingColors.green, transparent: true, opacity: .85 })); this.dots.set(n, dot); this.group.add(dot)
          const element = document.createElement('span'); element.className = 'student-point-label'; element.textContent = formatPointDisplay(n); const label = new CSS2DObject(element); this.labels.set(n, label); this.group.add(label)
        }
      }
      hit.position.set(...mathToScene(points[n], model.center)); hit.visible = enabled
      const pixelScale = 2 * camera.position.distanceTo(hit.position) * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / height
      hit.scale.setScalar(Math.max(.04, pixelScale * 9))
      const dot = this.dots.get(n), label = this.labels.get(n)
      if (dot && label) {
        dot.position.copy(hit.position)
        label.position.copy(hit.position).add(new THREE.Vector3(.08, .08, 0))
        dot.visible = enabled || highlights.has(n)
        label.visible = highlights.has(n) || (enabled && (hover === n || selected === n))
        dot.scale.setScalar(highlights.has(n) || hover === n || selected === n ? 1.5 : 1)
      }
    }
    const ring = (mesh: THREE.Mesh, n: string | null) => { mesh.visible = enabled && Boolean(n && points[n]); if (n && points[n]) { mesh.position.set(...mathToScene(points[n], model.center)); mesh.quaternion.copy(camera.quaternion); mesh.scale.setScalar(Math.max(1, camera.position.distanceTo(mesh.position) / 8)) } }
    ring(this.hoverRing, hover); ring(this.selectedRing, selected)
    if (model !== this.lastModel || lines !== this.lastLines) {
      for (const [id, line] of this.lines) if (!lines.some(l => l.id === id)) { this.group.remove(line); disposeObject(line); this.lines.delete(id) }
      for (const definition of lines) {
        let line = this.lines.get(definition.id)
        if (!points[definition.from] || !points[definition.to]) { if (line) line.visible = false; continue }
        const result = evaluateStudentLine(model, definition)
        if (!line) { line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial()); line.renderOrder = 12; this.lines.set(definition.id, line); this.group.add(line) }
        line.visible = true; line.material.dispose()
        line.material = result.valid ? new THREE.LineBasicMaterial({ color: drawingColors.green, transparent: true, opacity: .9, depthTest: false, depthWrite: false }) : new THREE.LineDashedMaterial({ color: drawingColors.amber, dashSize: .08, gapSize: .05, transparent: true, opacity: .9, depthTest: false, depthWrite: false })
        line.geometry.setFromPoints([definition.from, definition.to].map(n => new THREE.Vector3(...mathToScene(points[n], model.center)))); line.computeLineDistances()
      }
      this.lastModel = model; this.lastLines = lines
    }
  }
  dispose() { disposeObject(this.group) }
}
