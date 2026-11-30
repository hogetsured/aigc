import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import { mathToScene } from '../engine/geometryEngine'
import { AuxiliaryVisual, disposeObject, MathSceneVisual } from '../engine/sceneRenderer'
import type { CameraPreset, DirectorDirective, SceneModel } from '../engine/scenes'
import { StudentConstructionVisual } from '../engine/studentRenderer'
import { evaluateStudentLine, formatPointDisplay } from '../engine/studentConstruction'
import type { StudentAttempt, StudentLine } from '../engine/studentConstruction'
import { CustomPolyhedronVisual } from '../engine/customRenderer'
import { LiquidGlassPass } from '../engine/liquidGlassPass'
import { SurfaceSceneVisual } from '../engine/surfaceRenderer'
import type { SurfaceViewState } from '../engine/surfaceRenderer'
import type { StudentNormalOverlay } from '../engine/normalCheck'

export type { CameraView, DirectorDirective } from '../engine/scenes'
interface ViewportProps {
  cover: boolean
  model: SceneModel
  axes: boolean
  normals: boolean
  showCanvasLabels: boolean
  autoRotate: boolean
  panelOpen: boolean
  directive: DirectorDirective
  onInteract: () => void
  drawing: boolean
  studentLines: readonly StudentLine[]
  constructionSession: number
  clearToken: number
  onStudentAttempt: (attempt: StudentAttempt) => void
  surfaceView?: SurfaceViewState
  surfaceCameraToken?: { id: number; preset: CameraPreset }
  studentNormal?: StudentNormalOverlay | null
}

const labelOffsets = [[0, 0], [0, -20], [0, 20], [-20, -12], [20, -12], [-28, 14], [28, 14], [0, -40], [0, 40], [-48, 0], [48, 0]]

function placeLabels(layer: HTMLElement, obstacles: readonly DOMRect[]) {
  const layerRect = layer.getBoundingClientRect()
  const measurements = Array.from(layer.children).flatMap(child => {
    const label = child as HTMLElement
    if (label.style.display === 'none') return []
    const box = label.getBoundingClientRect()
    const bubble = label.classList.contains('hover-coordinate') ? label.querySelector('.point-coordinate')?.getBoundingClientRect() : undefined
    const rect = bubble ? new DOMRect(box.left, Math.min(box.top, bubble.top), bubble.right - box.left, Math.max(box.bottom, bubble.bottom) - Math.min(box.top, bubble.top)) : box
    const [x = 0, y = 0] = label.style.translate.split(' ').map(value => parseFloat(value) || 0)
    return [{ label, rect: new DOMRect(rect.x - x, rect.y - y, rect.width, rect.height) }]
  })
  const priority = (label: HTMLElement) => label.classList.contains('axis-label') ? 3 : label.classList.contains('math-point-label') ? 2 : Number(label.classList.contains('custom-highlight-plane-label'))
  measurements.sort((a, b) => priority(b.label) - priority(a.label))
  const occupied = [...obstacles]
  for (const { label, rect } of measurements) {
    const offset = labelOffsets.find(([x, y]) => {
      const left = rect.left + x, right = rect.right + x, top = rect.top + y, bottom = rect.bottom + y
      return left >= layerRect.left + 6 && top >= layerRect.top + 6 && right <= layerRect.right - 6 && bottom <= layerRect.bottom - 6
        && occupied.every(box => right + 3 <= box.left || left - 3 >= box.right || bottom + 3 <= box.top || top - 3 >= box.bottom)
    })
    const [x, y] = offset ?? labelOffsets[0]
    const translation = x || y ? `${x}px ${y}px` : ''
    if (label.style.translate !== translation) label.style.translate = translation
    occupied.push(new DOMRect(rect.x + x, rect.y + y, rect.width, rect.height))
  }
}

export function Viewport3D(props: ViewportProps) {
  const host = useRef<HTMLDivElement>(null)
  const live = useRef(props)
  const [unavailable, setUnavailable] = useState(false)
  const [selectedName, setSelectedName] = useState<string | null>(null)
  useEffect(() => { live.current = props }, [props])

  useEffect(() => {
    const container = host.current
    const shell = container?.closest<HTMLElement>('.app-shell')
    if (!container || !shell) return
    let renderer: THREE.WebGLRenderer
    try {
      const canvas = document.createElement('canvas')
      const attributes = { alpha: true, antialias: true, powerPreference: 'high-performance' } as const
      const context = canvas.getContext('webgl2', attributes) as WebGL2RenderingContext | null
      if (!context) throw new Error('WebGL2 unavailable')
      renderer = new THREE.WebGLRenderer({ ...attributes, canvas, context })
    }
    catch {
      const frame = requestAnimationFrame(() => setUnavailable(true))
      return () => cancelAnimationFrame(frame)
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setClearColor(0x000000, 0)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.domElement.setAttribute('aria-label', '确定性三维几何场景：拖拽旋转，滚轮缩放')
    renderer.domElement.setAttribute('role', 'img')
    container.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    const glass = new LiquidGlassPass(renderer, scene)
    let contextLost = false, dirty = true
    const onContextLost = (event: Event) => {
      event.preventDefault()
      contextLost = true
      shell.classList.remove('webgl-liquid-glass')
    }
    const onContextRestored = () => { contextLost = false; dirty = true }
    renderer.domElement.addEventListener('webglcontextlost', onContextLost)
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored)
    const labels = new CSS2DRenderer()
    labels.domElement.className = 'vertex-label-layer'
    labels.domElement.setAttribute('aria-hidden', 'true')
    container.appendChild(labels.domElement)

    scene.fog = new THREE.FogExp2('#EBF1F8', 0.035)
    scene.add(new THREE.HemisphereLight('#FFFFFF', '#A9C4DE', 1.75))
    const keyLight = new THREE.DirectionalLight('#FFF5E4', 2.0)
    keyLight.position.set(-3, 6, 4)
    scene.add(keyLight)
    const camera = new THREE.PerspectiveCamera(37, 1, 0.1, 80)
    const initial = new THREE.Vector3(5.1, 3.9, 6.5)
    camera.position.copy(initial)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.065
    controls.enablePan = false
    controls.minDistance = 4
    controls.maxDistance = 16
    controls.maxPolarAngle = Math.PI * 0.91
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const context = canvas.getContext('2d')!
    const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64)
    gradient.addColorStop(0, '#fff')
    gradient.addColorStop(0.12, 'rgba(255,255,255,0.8)')
    gradient.addColorStop(0.35, 'rgba(255,255,255,0.16)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, 128, 128)
    const glowTexture = new THREE.CanvasTexture(canvas)
    const atmosphere = new THREE.Group()
    const grid = new THREE.GridHelper(24, 48, '#9AABC1', '#ACBDCF')
    grid.material.transparent = true
    grid.material.opacity = 0.17
    grid.material.depthWrite = false
    grid.material.onBeforeCompile = shader => {
      shader.vertexShader = 'varying vec2 gridPoint;\n' + shader.vertexShader
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ngridPoint = position.xz;')
      shader.fragmentShader = 'varying vec2 gridPoint;\n' + shader.fragmentShader
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', 'diffuseColor.a *= 1.0 - smoothstep(3.0, 11.8, length(gridPoint));\n#include <opaque_fragment>')
    }
    atmosphere.add(grid)
    scene.add(atmosphere)
    const student = new StudentConstructionVisual(); scene.add(student.group)
    const customVisual = new CustomPolyhedronVisual(); scene.add(customVisual.group)
    const surfaceVisual = new SurfaceSceneVisual(); scene.add(surfaceVisual.group)
    let surfaceSceneId = '', surfaceCameraId = 0
    let highlightedPlanes: readonly ('plane1' | 'plane2')[] | null = null
    let highlightedFaces: readonly string[] = []
    let highlightedCustomPlanes: readonly (readonly string[])[] = []
    let dimForExternalHighlight = false
    const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2()
    let hovered: string | null = null, selected: string | null = null, studentSequence = 0, seenSession = -1, seenClear = -1
    let coordinatePointer: { clientX: number; clientY: number } | null = null
    let press: { id: number; x: number; y: number; time: number; point: string | null; moved: boolean } | null = null
    const pick = (event: { clientX: number; clientY: number }, vertices?: SceneModel['polyhedron']['vertices']) => {
      const bounds = renderer.domElement.getBoundingClientRect()
      pointer.set((event.clientX - bounds.left) / bounds.width * 2 - 1, -(event.clientY - bounds.top) / bounds.height * 2 + 1)
      raycaster.setFromCamera(pointer, camera); student.group.updateMatrixWorld(true)
      return student.pick(raycaster, vertices)
    }
    const pointerDown = (event: PointerEvent) => {
      if (coordinatePointer) { coordinatePointer = null; dirty = true }
      if (!event.isPrimary) { press = null; return }
      if (!live.current.drawing || event.button !== 0) return
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now(), point: pick(event), moved: false }
    }
    const pointerMove = (event: PointerEvent) => {
      const nextPointer = event.pointerType === 'mouse' && event.buttons === 0 ? event : null
      if (live.current.axes && !live.current.showCanvasLabels && (nextPointer || coordinatePointer)) dirty = true
      coordinatePointer = nextPointer
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 5) press.moved = true
      hovered = live.current.drawing ? pick(event) : null
      renderer.domElement.style.cursor = live.current.drawing ? hovered ? 'pointer' : 'crosshair' : ''
    }
    const pointerUp = (event: PointerEvent) => {
      const down = press; press = null
      if (!live.current.drawing || !down || down.id !== event.pointerId || down.moved || Math.hypot(event.clientX - down.x, event.clientY - down.y) >= 5 || performance.now() - down.time > 500) return
      const name = pick(event)
      if (!name || name !== down.point) return
      if (!selected || selected === name) { selected = selected === name ? null : name; setSelectedName(selected); return }
      const from = selected; selected = null; setSelectedName(null)
      try {
        const model = live.current.model, line = { id: ++studentSequence, from, to: name }
        live.current.onStudentAttempt({ ...line, result: evaluateStudentLine(model, line), sceneId: model.id, parameterValue: model.value })
      } catch { /* A disappearing intersection is canceled, never connected to an invented origin. */ }
    }
    const pointerLeave = () => { hovered = null; coordinatePointer = null; dirty = true; renderer.domElement.style.cursor = '' }
    const pointerCancel = () => { press = null; pointerLeave() }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { selected = null; setSelectedName(null) } }
    renderer.domElement.addEventListener('pointerdown', pointerDown)
    renderer.domElement.addEventListener('pointermove', pointerMove)
    renderer.domElement.addEventListener('pointerup', pointerUp)
    renderer.domElement.addEventListener('pointerleave', pointerLeave)
    renderer.domElement.addEventListener('pointercancel', pointerCancel)
    window.addEventListener('keydown', escape)

    let width = 1, height = 1, dockWidth = 320, islandMargin = 16
    let offsetX = 0, offsetY = 0
    let previousPanelEdge: number | null = null
    const framing = ({ cover, panelOpen, axes }: ViewportProps) => {
      const desktop = width >= 900
      if (cover) {
        const scale = Math.max(1, height / (width * .7))
        const desktopFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(29) / 2) * scale))
        return {
          x: desktop ? width * .21 : 0,
          y: desktop ? height * .015 : height * .2,
          fov: desktop ? desktopFov : targetFov(width, false, 62),
        }
      }
      const besidePanel = desktop && panelOpen && glass.readingLeft !== null
      const rightInset = besidePanel ? width - glass.readingLeft! + islandMargin : 0
      const leftInset = besidePanel ? Math.min(dockWidth + islandMargin * 2, (width - rightInset) * .52) : 0
      if (!desktop && panelOpen) {
        const stageTop = 116
        const stageBottom = height * .32 - islandMargin
        const availableHeight = stageBottom - stageTop
        if (availableHeight >= 60) {
          const lensScale = Math.max(.9, (height / 844) * (138 / availableHeight))
          const fov = THREE.MathUtils.radToDeg(2 * Math.atan(lensScale * (axes ? 1.55 : 1.2)))
          return { x: 0, y: height / 2 - (stageTop + stageBottom) / 2, fov }
        }
      }
      const verticalOffset = desktop ? THREE.MathUtils.clamp(height * .025, 12, 24) : height * .026
      return { fov: targetFov(width - leftInset - rightInset, axes, axes ? 72 : 64), x: (rightInset - leftInset) / 2, y: verticalOffset }
    }
    const targetFov = (visibleWidth: number, axes: boolean, mobileMinimum = 72) => {
      const angle = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(37) / 2) * Math.max(1, height / (Math.max(visibleWidth, 200) * 1.42)) * (axes ? 1.23 : 1)))
      return width <= 600 ? Math.max(mobileMinimum, angle) : angle
    }
    const resize = () => {
      width = Math.max(container.clientWidth, 1)
      height = Math.max(container.clientHeight, 1)
      const style = getComputedStyle(container)
      dockWidth = parseFloat(style.getPropertyValue('--parameter-dock-width'))
      islandMargin = parseFloat(style.getPropertyValue('--spacing-island'))
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      renderer.setSize(width, height)
      glass.resize(renderer, width, height)
      labels.setSize(width, height)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      dirty = true
    }
    const observer = new ResizeObserver(resize)
    observer.observe(container)
    window.addEventListener('resize', resize)
    void document.fonts.ready.then(() => { dirty = true })
    resize()

    let visual: MathSceneVisual | null = null, auxiliary: AuxiliaryVisual | null = null
    let sceneId = '', lastDirective = -1, auxStart = 0, auxEnd = 0
    let highlighted = new Set<string>()
    let completionVisible = false
    let transition: { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; start: number; duration: number } | null = null
    let layoutTransition: { x: number; y: number; fov: number; start: number } | null = null
    let orbiting = false
    const interrupt = () => {
      orbiting = true
      transition = null
      if (!live.current.cover) live.current.onInteract()
    }
    const endOrbit = () => { orbiting = false }
    controls.addEventListener('start', interrupt)
    controls.addEventListener('end', endOrbit)
    const presets: Record<CameraPreset, THREE.Vector3> = {
      reset: initial, iso: new THREE.Vector3(4.7, 4.7, 4.7), front: new THREE.Vector3(0, 0.15, 7.3),
      top: new THREE.Vector3(0, 7.5, 0.001), side: new THREE.Vector3(7.3, 0.15, 0), demo: new THREE.Vector3(4.8, 3.3, 5.3),
    }
    let frame = 0, lastTime = performance.now()
    let lastRendered: ViewportProps | null = null
    const previousCamera = new THREE.Matrix4(), previousProjection = new THREE.Matrix4()
    let previousHover: string | null = null, previousSelection: string | null = null
    const animate = (now: number) => {
      frame = requestAnimationFrame(animate)
      const delta = Math.min((now - lastTime) / 1000, 0.05)
      lastTime = now
      if (contextLost) return
      if (renderer.getPixelRatio() !== Math.min(window.devicePixelRatio, 2)) resize()
      const state = live.current, model = state.model
      const viewChanged = lastRendered !== null && lastRendered.cover !== state.cover
      const viewDuration = reducedMotion.matches ? 0 : 360
      if (viewChanged) layoutTransition = { x: offsetX, y: offsetY, fov: camera.fov, start: now }
      const sessionChanged = seenSession !== state.constructionSession
      const polyMode = state.cover || !state.surfaceView
      const leavingSurface = polyMode && Boolean(surfaceSceneId)
      const polySceneSwitch = sessionChanged || model.id !== sceneId || leavingSurface
      if (sessionChanged || seenClear !== state.clearToken || !state.drawing && selected) {
        seenSession = state.constructionSession; seenClear = state.clearToken; selected = hovered = null; coordinatePointer = null; press = null; setSelectedName(null)
      }
      if (sessionChanged || model.id !== sceneId) {
        highlighted = new Set()
        highlightedPlanes = null
        highlightedFaces = []
        highlightedCustomPlanes = []
        dimForExternalHighlight = false
        completionVisible = false
        auxiliary?.dispose()
        auxiliary = null
        auxEnd = 0
        dirty = true
      }
      if (model.id !== sceneId) {
        visual?.dispose()
        sceneId = model.id
        visual = new MathSceneVisual(model, glowTexture)
        scene.add(visual.group)
        grid.position.y = Math.min(...Object.values(model.polyhedron.vertices).map(point => point.z - model.center.z)) - 0.1
      }
      if (lastDirective !== state.directive.id || leavingSurface) {
        const directiveChanged = lastDirective !== state.directive.id
        lastDirective = state.directive.id
        const directive = state.directive
        dirty = true
        if (directiveChanged && directive.clearOverlays) {
          highlighted = new Set()
          highlightedFaces = []
          highlightedCustomPlanes = []
          highlightedPlanes = directive.highlightPlanes ?? []
          dimForExternalHighlight = false
          auxiliary?.dispose()
          auxiliary = null
          auxEnd = 0
          completionVisible = false
        }
        const camPreset = directive.cameraPreset ?? (leavingSurface ? 'reset' : undefined)
        if (polyMode && (camPreset || directive.cameraPosition || directive.cameraTarget)) {
          controls.autoRotate = false
          controls.enableDamping = false
          controls.update(0)
          controls.enableDamping = true
          const sphere = model.custom?.circumsphere
          const target = new THREE.Vector3(...mathToScene(directive.cameraTarget ?? sphere?.center ?? model.center, model.center))
          const fitCenter = sphere ? target : new THREE.Vector3()
          const radius = Math.max(...Object.values(model.polyhedron.vertices).map(p => new THREE.Vector3(...mathToScene(p, model.center)).distanceTo(fitCenter)),
            sphere ? sphere.radius + new THREE.Vector3(...mathToScene(sphere.center, model.center)).distanceTo(target) : 0)
          const fitScale = Math.max(1, radius / 1.8)
          controls.maxDistance = Math.max(16, 16 * fitScale)
          camera.far = Math.max(80, 80 * fitScale)
          if (scene.fog instanceof THREE.FogExp2) scene.fog.density = .035 / fitScale
          camera.updateProjectionMatrix()
          const modelDistance = model.kind === 'folding' ? 1.18 : model.kind === 'sphere' ? 1.12 : model.kind === 'section' ? 0.9 : 0.96
          const presetDistance = (width >= 900 && !state.cover ? 1.04 : 0.96) * modelDistance
          const position = directive.cameraPosition ? new THREE.Vector3(...mathToScene(directive.cameraPosition, model.center)) : camPreset ? presets[camPreset].clone().multiplyScalar(fitScale * presetDistance).add(target) : camera.position.clone()
          const zoomInStart = !viewChanged && !state.cover && polySceneSwitch && !directive.cameraPosition
            ? target.clone().add(position.clone().sub(target).multiplyScalar(1.22))
            : camera.position.clone()
          transition = {
            from: zoomInStart,
            to: position,
            targetFrom: !viewChanged && !state.cover && polySceneSwitch ? target.clone() : controls.target.clone(),
            targetTo: target,
            start: now,
            duration: viewChanged ? viewDuration : state.cover ? 0 : polySceneSwitch ? 650 : directive.durationMs ?? 1100,
          }
        }
        if (directiveChanged && directive.highlightPoints) highlighted = new Set(directive.highlightPoints)
        if (directiveChanged && directive.highlightFaces !== undefined) highlightedFaces = directive.highlightFaces
        if (directiveChanged && directive.highlightCustomPlanes !== undefined) highlightedCustomPlanes = directive.highlightCustomPlanes
        if (directiveChanged && directive.highlightPlanes !== undefined) {
          highlightedPlanes = directive.highlightPlanes
          dimForExternalHighlight = false
        } else if (directiveChanged && (directive.highlightFaces?.length || directive.highlightCustomPlanes?.length)) {
          dimForExternalHighlight = true
        } else if (directiveChanged && !highlightedFaces.length && !highlightedCustomPlanes.length) {
          dimForExternalHighlight = false
        }
        if (directiveChanged && typeof directive.showCompletionBox === 'boolean') completionVisible = directive.showCompletionBox
        if (directiveChanged && directive.drawAuxLines) {
          auxiliary?.dispose()
          const targetLines = [model.customTargets?.line, model.customTargets?.line2, model.custom?.intersection?.names]
          const lines = directive.drawAuxLines.filter(({ from, to }) => !targetLines.some(pair =>
            pair && ((pair[0] === from && pair[1] === to) || (pair[0] === to && pair[1] === from)),
          ))
          auxiliary = lines.length ? new AuxiliaryVisual(lines) : null
          if (auxiliary) scene.add(auxiliary.group)
          auxStart = now
          auxEnd = lines.length ? now + 650 + (lines.length - 1) * 240 : 0
        }
      }
      if (transition) {
        const progress = transition.duration === 0 ? 1 : Math.min((now - transition.start) / transition.duration, 1)
        const ease = 1 - (1 - progress) ** 4
        camera.position.lerpVectors(transition.from, transition.to, ease)
        controls.target.lerpVectors(transition.targetFrom, transition.targetTo, ease)
        camera.lookAt(controls.target)
        if (progress === 1) { transition = null; controls.update(0) }
      } else {
        controls.autoRotate = state.cover ? !orbiting && !reducedMotion.matches : state.autoRotate
        controls.autoRotateSpeed = state.cover ? .48 : .65
        controls.update(delta)
      }
      const layoutChanged = glass.syncIslands(shell, container)
      const panelResizing = width >= 900 && glass.readingLeft !== null && previousPanelEdge !== null && glass.readingLeft !== previousPanelEdge
      previousPanelEdge = glass.readingLeft
      const view = framing(state)
      if (layoutTransition) {
        const progress = viewDuration === 0 ? 1 : Math.min((now - layoutTransition.start) / viewDuration, 1)
        const eased = 1 - (1 - progress) ** 3
        offsetX = THREE.MathUtils.lerp(layoutTransition.x, view.x, eased)
        offsetY = THREE.MathUtils.lerp(layoutTransition.y, view.y, eased)
        camera.fov = THREE.MathUtils.lerp(layoutTransition.fov, view.fov, eased)
        if (progress === 1) layoutTransition = null
      } else {
        offsetX = panelResizing || !lastRendered ? view.x : THREE.MathUtils.damp(offsetX, view.x, 6, delta)
        offsetY = !lastRendered ? view.y : THREE.MathUtils.damp(offsetY, view.y, 6, delta)
        camera.fov = panelResizing || !lastRendered ? view.fov : THREE.MathUtils.damp(camera.fov, view.fov, 6, delta)
      }
      camera.setViewOffset(width, height, offsetX, offsetY, width, height)
      camera.updateMatrixWorld()
      const moved = camera.matrixWorld.elements.some((value, index) => Math.abs(value - previousCamera.elements[index]) > 0.00008)
        || camera.projectionMatrix.elements.some((value, index) => Math.abs(value - previousProjection.elements[index]) > 0.00008)
      if (!dirty && !moved && !layoutChanged && state === lastRendered && hovered === previousHover && selected === previousSelection && !highlighted.size && now > auxEnd + 50) return
      dirty = false
      lastRendered = state
      previousHover = hovered
      previousSelection = selected
      previousCamera.copy(camera.matrixWorld)
      previousProjection.copy(camera.projectionMatrix)
      if (polyMode) {
        if (surfaceSceneId) {
          surfaceSceneId = ''
          surfaceVisual.group.visible = false
          if (visual) visual.group.visible = true
          customVisual.group.visible = true
          student.group.visible = true
          if (auxiliary) auxiliary.group.visible = true
          grid.position.y = Math.min(...Object.values(model.polyhedron.vertices).map(point => point.z - model.center.z)) - 0.1
          dirty = true
        }
        student.update(model, camera, height, state.drawing, state.studentLines, hovered, selected, highlighted, completionVisible)
        const hoveredVertex = state.axes && !state.showCanvasLabels && coordinatePointer ? pick(coordinatePointer, model.polyhedron.vertices) : null
        visual?.update(model, state.axes, highlighted, now, completionVisible, state.showCanvasLabels, hoveredVertex, highlightedFaces, highlightedCustomPlanes)
        if (visual && auxiliary) auxiliary.update(visual, model.center, now - auxStart)
        customVisual.update(model, state.normals, highlightedPlanes, state.showCanvasLabels, dimForExternalHighlight, state.studentNormal)
      } else if (state.surfaceView) {
        if (visual) visual.group.visible = false
        customVisual.group.visible = false
        student.group.visible = false
        if (auxiliary) auxiliary.group.visible = false
        surfaceVisual.update(state.surfaceView, state.axes, state.showCanvasLabels)
        const sFrame = surfaceVisual.getFraming()
        grid.position.y = sFrame.floorY
        const camChanged = Boolean(state.surfaceCameraToken && state.surfaceCameraToken.id !== surfaceCameraId)
        if (state.surfaceView.id !== surfaceSceneId || camChanged) {
          const camPreset = camChanged && state.surfaceCameraToken ? state.surfaceCameraToken.preset : 'reset'
          if (state.surfaceCameraToken) surfaceCameraId = state.surfaceCameraToken.id
          const isNewSurface = state.surfaceView.id !== surfaceSceneId
          surfaceSceneId = state.surfaceView.id
          controls.autoRotate = false
          controls.enableDamping = false
          controls.update(0)
          controls.enableDamping = true
          const fitScale = Math.max(0.85, sFrame.radius / 2.25)
          controls.maxDistance = Math.max(16, 16 * fitScale)
          camera.far = Math.max(80, 80 * fitScale)
          if (scene.fog instanceof THREE.FogExp2) scene.fog.density = .035 / fitScale
          camera.updateProjectionMatrix()
          const targetTo = new THREE.Vector3(0, 0, 0)
          const position = presets[camPreset].clone().multiplyScalar(fitScale * (width >= 900 ? 0.92 : 0.88))
          const zoomInStart = isNewSurface
            ? targetTo.clone().add(position.clone().sub(targetTo).multiplyScalar(1.22))
            : camera.position.clone()
          transition = {
            from: zoomInStart,
            to: position,
            targetFrom: isNewSurface ? targetTo.clone() : controls.target.clone(),
            targetTo,
            start: now,
            duration: isNewSurface ? 650 : 950,
          }
        }
      }
      glass.render(renderer, scene, camera)
      // React can replace the shell classes during workbench transitions.
      if (!shell.classList.contains('webgl-liquid-glass')) shell.classList.add('webgl-liquid-glass')
      if (!state.cover) {
        labels.render(scene, camera)
        const obstacles = Array.from(shell.querySelectorAll<HTMLElement>('.workbench-overlay [data-liquid-glass], .scene-heading h1, .coordinate-origin'))
          .filter(element => getComputedStyle(element).visibility === 'visible')
          .map(element => element.getBoundingClientRect())
        placeLabels(labels.domElement, obstacles)
      }
    }
    frame = requestAnimationFrame(animate)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', resize)
      controls.removeEventListener('start', interrupt)
      controls.removeEventListener('end', endOrbit)
      controls.dispose()
      student.dispose()
      customVisual.dispose()
      surfaceVisual.dispose()
      renderer.domElement.removeEventListener('pointerdown', pointerDown)
      renderer.domElement.removeEventListener('pointermove', pointerMove)
      renderer.domElement.removeEventListener('pointerup', pointerUp)
      renderer.domElement.removeEventListener('pointerleave', pointerLeave)
      renderer.domElement.removeEventListener('pointercancel', pointerCancel)
      window.removeEventListener('keydown', escape)
      visual?.dispose()
      auxiliary?.dispose()
      disposeObject(atmosphere)
      glowTexture.dispose()
      glass.dispose()
      shell.classList.remove('webgl-liquid-glass')
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost)
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored)
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
      labels.domElement.remove()
    }
  }, [])

  return <div ref={host} className="three-viewport">
    {props.drawing && <div className="picking-hint liquid-glass glass-capsule" role="status">{selectedName ? `已选 ${formatPointDisplay(selectedName)} · 再点一个点完成连线 · Esc 取消` : '依次短点两个顶点 / 中点 / 截面交点 · 拖拽仍可旋转'}</div>}
    {unavailable && <div className="webgl-fallback liquid-glass-heavy"><strong>当前浏览器未启用 3D 渲染</strong><p>请开启硬件加速后刷新。下方数学数据仍由求解器独立计算。</p></div>}
  </div>
}
