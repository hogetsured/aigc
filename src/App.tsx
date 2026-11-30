import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ArrowUpRight, Box, Sparkles } from 'lucide-react'
import { CoverStage } from './components/CoverStage'
import { AboutModal } from './components/AboutModal'
import { AccessCodeModal } from './components/AccessCodeModal'
import { CameraDock, HeaderIsland, ParameterDock } from './components/ControlIslands'
import type { TeachingMode } from './components/ControlIslands'
import { CanvasGestureHint, OnboardingTour } from './components/OnboardingTour'
import { hasCompletedOnboarding, hasSeenGestureHint, markGestureHintSeen, markOnboardingCompleted } from './services/onboardingSession'
import { DirectorPanel } from './components/DirectorPanel'
import { MathProse } from './components/MathMessage'
import { HistoryDrawer } from './components/HistoryDrawer'
import type { QueuedProblemImage } from './services/quickProblemImport'
import type { ModelingDraft } from './components/ModelingPanel'
import { Viewport3D } from './components/Viewport3D'
import { openingModel, useDirectorController } from './hooks/useDirectorController'
import type { Workspace } from './hooks/useDirectorController'
import { presetsForTab } from './data/presets'
import type { GuideLevel, GuideStep, PresetId } from './data/presets'
import { modeledProblemText, TRAPEZOID_EXAMPLE } from '../shared/customProblem'
import { restoreParentProblem, validateCompiledProblem } from '../shared/problemCompiler'
import type { CameraView, DirectorDirective } from './engine/scenes'
import { toDirectorDirective } from '../shared/socratic'
import type { PedagogyJson } from '../shared/socratic'
import type { SceneDSL } from './engine/sceneDsl'
import { splitNumberedProblem } from './engine/pedagogyPlan'
import type { CompileStage } from '../shared/compileProgress'
import { requestProblem, subscribeAuthRequired } from './services/guideApi'
import { formatPointDisplay } from './engine/studentConstruction'
import type { StudentAttempt, StudentLine } from './engine/studentConstruction'
import type { ConstructionNotice } from './components/DirectorPanel'
import { readProblemHistory, saveProblem, saveSurfaceProblem, validateHistoryEntry, writeProblemHistory } from './services/problemHistory'
import type { HistoryGuide, ProblemHistoryEntry, SurfaceHistoryGuide } from './services/problemHistory'
import { clampDirectorPanelWidth, DIRECTOR_PANEL_DEFAULT, DIRECTOR_PANEL_MAX } from './components/directorLayout'
import { readCoverView, rememberCoverView } from './services/coverSession'
import { DEFAULT_AI_SURFACE_PRESET, SURFACE_PRESETS } from './data/surfacePresets'
import type { SurfacePresetItem } from './data/surfacePresets'
import { SurfaceDock } from './components/SurfaceDock'
import { SurfaceLabPanel } from './components/SurfaceLabPanel'
import type { SurfaceDraft } from './components/SurfaceLabPanel'
import type { SurfaceDemoMode, SurfaceGridMode, SurfaceSectionMode, SurfaceViewState } from './engine/surfaceRenderer'
import type { IntegralRegionDSL, SurfaceDSL } from '../shared/surfaceCompiler'
import type { SurfaceGuideDirectives, SurfaceHighlightPart } from '../shared/surfaceGuide'
import type { StudentNormalOverlay } from './engine/normalCheck'

const classicGroups = ['截面', '翻折', '外接球'].map((label, index) => ({ label, presets: presetsForTab(index) }))
const surfaceClassicGroups = (['旋转体', '重积分'] as const).map(label => ({ label, presets: SURFACE_PRESETS.filter(item => item.group === label) }))
const coverDirective: DirectorDirective = { id: -2, cameraPreset: 'reset', highlightPoints: [], drawAuxLines: [], showCompletionBox: false }

interface SubQuestionScenes {
  activeIndex: number
  primaryIndex: number
  cache: Map<number, SceneDSL>
  diagramNotes?: string
}

function initialSubQuestionScenes(dsl: SceneDSL, diagramNotes?: string): SubQuestionScenes | undefined {
  const index = dsl.pedagogyPlan?.subQuestionScopes?.find(scope => scope.modeled)?.index
  if (index === undefined || (dsl.pedagogyPlan?.subQuestions?.length ?? 0) < 2) return
  return { activeIndex: index, primaryIndex: index, cache: new Map([[index, dsl]]), diagramNotes }
}

function App() {
  const controller=useDirectorController()
  const {model,preset,workspace,axes,normals,directive,send}=controller
  const modeling = workspace === 'modeling'
  const surfaceWorkspace = workspace === 'surface'
  const library = workspace === 'library'
  const [view, setViewState] = useState(readCoverView)
  const cover = view === 'cover'
  const previousView = useRef(view)
  const [autoRotate,setAutoRotate]=useState(false)
  const [preferredWidth, setPreferredWidth] = useState(DIRECTOR_PANEL_DEFAULT)
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  const mobile = viewportWidth < 900
  const [desktopPanelOpen, setDesktopPanelOpen] = useState(true)
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false)
  const [metricsOpen, setMetricsOpen] = useState(false)
  const panelOpen = mobile ? mobilePanelOpen : desktopPanelOpen
  const setPanelOpen = mobile ? setMobilePanelOpen : setDesktopPanelOpen
  const panelMaxWidth = clampDirectorPanelWidth(DIRECTOR_PANEL_MAX, viewportWidth)
  const panelWidth = clampDirectorPanelWidth(preferredWidth, viewportWidth)
  useEffect(() => {
    const resize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  useEffect(() => {
    if (previousView.current === view) return
    previousView.current = view
    document.getElementById(cover ? 'cover-title' : 'return-to-cover')?.focus({ preventScroll: true })
  }, [cover, view])
  const [activeView,setActiveView]=useState<CameraView|null>('reset')
  const [feedback,setFeedback]=useState('')
  const [mode,setMode]=useState<TeachingMode>('student'),[tutorLevel,setTutorLevel]=useState<GuideLevel>(1)
  const [teacherLevel,setTeacherLevel]=useState<GuideLevel>(1)
  const level = mode === 'teacher' ? teacherLevel : tutorLevel
  const [draft, setDraft] = useState<ModelingDraft>({ text: TRAPEZOID_EXAMPLE, expanded: false })
  const [editorRevision, setEditorRevision] = useState(0)
  const [editorFocusRevision, setEditorFocusRevision] = useState<number | null>(null)
  const [queuedImport, setQueuedImport] = useState<QueuedProblemImage | null>(null)
  const importSequence = useRef(0)
  const consumeImport = useCallback((id: number) => {
    setQueuedImport(current => current?.id === id ? null : current)
  }, [])
  const [showCanvasLabels, setShowCanvasLabels] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  const [authOpen, setAuthOpen] = useState(false)
  const [onboardingOpen, setOnboardingOpen] = useState(false)
  const [canvasInteracted, setCanvasInteracted] = useState(false)
  const [gestureHintVisible, setGestureHintVisible] = useState(false)
  const gestureHintTimer = useRef<number | null>(null)
  useEffect(() => subscribeAuthRequired(() => setAuthOpen(true)), [])
  useEffect(() => () => {
    if (gestureHintTimer.current !== null) window.clearTimeout(gestureHintTimer.current)
  }, [])
  useEffect(() => {
    if (cover) return
    if (!hasCompletedOnboarding()) {
      const timer = window.setTimeout(() => { setOnboardingOpen(true) }, 480)
      return () => window.clearTimeout(timer)
    }
    if (!hasSeenGestureHint()) {
      const showTimer = window.setTimeout(() => { setGestureHintVisible(true) }, 350)
      const hideTimer = window.setTimeout(() => {
        setGestureHintVisible(false)
        markGestureHintSeen()
      }, 6850)
      return () => {
        window.clearTimeout(showTimer)
        window.clearTimeout(hideTimer)
      }
    }
  }, [cover])
  const [history, setHistory] = useState(readProblemHistory)
  const historyRef = useRef(history)
  const [activeHistoryId, setActiveHistoryId] = useState<string>()
  const [savedGuide, setSavedGuide] = useState<HistoryGuide>()
  const [subQuestionScenes, setSubQuestionScenes] = useState<SubQuestionScenes>()
  const [compilingSubQuestion, setCompilingSubQuestion] = useState<number>()
  const [subQuestionProgress, setSubQuestionProgress] = useState<{ stage?: CompileStage; elapsedSec: number } | null>(null)
  const [subQuestionError, setSubQuestionError] = useState<{ index: number; message: string }>()
  const subQuestionFlight = useRef<AbortController | null>(null)
  useEffect(() => () => subQuestionFlight.current?.abort(), [])
  const subQuestionViews = modeling ? subQuestionScenes : undefined
  const primaryQuestionView = subQuestionScenes?.activeIndex === subQuestionScenes?.primaryIndex
  const [drawing,setDrawing]=useState(false),[studentLines,setStudentLines]=useState<StudentLine[]>([]),[clearToken,setClearToken]=useState(0)
  const [studentNormal,setStudentNormal]=useState<StudentNormalOverlay | null>(null)
  const [constructionEvent,setConstructionEvent]=useState<ConstructionNotice|null>(null),[lineNotice,setLineNotice]=useState<{valid:boolean;text:string}|null>(null)
  const studentSerial=useRef(0)
  const initialSurface = DEFAULT_AI_SURFACE_PRESET
  const [libraryKind, setLibraryKind] = useState<'polyhedron' | 'surface'>('polyhedron')
  const [librarySurfacePreset, setLibrarySurfacePreset] = useState<SurfacePresetItem>(SURFACE_PRESETS[0])
  const [librarySurfaceId, setLibrarySurfaceId] = useState('lib-surf-0')
  const [aiSurfaceId, setAiSurfaceId] = useState('ai-surf-0')
  const [aiSurfaceDsl, setAiSurfaceDsl] = useState<SurfaceDSL>(initialSurface.dsl)
  const isSurfaceLibrary = library && libraryKind === 'surface'
  const surfaceActive = surfaceWorkspace || isSurfaceLibrary
  const activeSurfaceId = isSurfaceLibrary ? librarySurfaceId : aiSurfaceId
  const activeSurfaceDsl = isSurfaceLibrary ? librarySurfacePreset.dsl : aiSurfaceDsl
  const [surfaceParam, setSurfaceParam] = useState(initialSurface.dsl.parameter.initial)
  const [surfaceDemoMode, setSurfaceDemoMode] = useState<SurfaceDemoMode>(initialSurface.dsl.kind === 'integral_region' ? initialSurface.dsl.defaultDemoMode : 'ray')
  const [surfaceGridMode, setSurfaceGridMode] = useState<SurfaceGridMode>('auto')
  const [surfaceShowProjection, setSurfaceShowProjection] = useState(true)
  const [surfaceShowSpheres, setSurfaceShowSpheres] = useState(
    initialSurface.dsl.kind === 'revolution_solid' ? Boolean(initialSurface.dsl.showInscribedSphere || initialSurface.dsl.showCircumscribedSphere) : true,
  )
  const [surfaceSectionMode, setSurfaceSectionMode] = useState<SurfaceSectionMode>(
    initialSurface.dsl.kind === 'revolution_solid' ? (initialSurface.dsl.sectionPlane?.mode ?? 'horizontal') : 'horizontal',
  )
  const [surfaceRayPoint, setSurfaceRayPoint] = useState<[number, number] | null>(null)
  const [surfaceSliceZ, setSurfaceSliceZ] = useState<number | null>(null)
  const [surfaceTiltDeg, setSurfaceTiltDeg] = useState<number | null>(null)
  const [surfaceHighlightPart, setSurfaceHighlightPart] = useState<SurfaceHighlightPart>('none')
  const [surfaceRevealBounds, setSurfaceRevealBounds] = useState(false)
  const [surfaceSweepSwapped, setSurfaceSweepSwapped] = useState(false)
  const [surfaceStudentOverlay, setSurfaceStudentOverlay] = useState<IntegralRegionDSL | null>(null)
  const [surfaceTeacherStep, setSurfaceTeacherStep] = useState<1 | 2 | 3>(1)
  const [surfaceDraft, setSurfaceDraft] = useState<SurfaceDraft>({ text: initialSurface.dsl.statement })
  const [surfaceComposerExpanded, setSurfaceComposerExpanded] = useState(false)
  const [surfaceEditorRevision, setSurfaceEditorRevision] = useState(0)
  const [surfaceEditorFocusRevision, setSurfaceEditorFocusRevision] = useState<number | null>(null)
  const [surfaceQueuedImport, setSurfaceQueuedImport] = useState<QueuedProblemImage | null>(null)
  const [surfaceQueuedCompile, setSurfaceQueuedCompile] = useState<{ id: number; statement: string; diagramNotes?: string; autoRouteNotice?: string } | null>(null)
  const [activeSurfaceHistoryId, setActiveSurfaceHistoryId] = useState<string>()
  const [savedSurfaceGuide, setSavedSurfaceGuide] = useState<SurfaceHistoryGuide>()
  const consumeSurfaceImport = useCallback((id: number) => {
    setSurfaceQueuedImport(current => current?.id === id ? null : current)
  }, [])
  const consumeSurfaceCompile = useCallback((id: number) => {
    setSurfaceQueuedCompile(current => current?.id === id ? null : current)
  }, [])
  const [surfaceCameraToken, setSurfaceCameraToken] = useState<{ id: number; preset: CameraView }>({ id: 0, preset: 'reset' })
  const surfaceSeq = useRef(0)
  const surfaceView: SurfaceViewState | undefined = !cover && surfaceActive ? {
    id: activeSurfaceId,
    dsl: activeSurfaceDsl,
    param: surfaceParam,
    demoMode: surfaceDemoMode,
    gridMode: surfaceGridMode,
    showProjection: surfaceShowProjection,
    showSpheres: surfaceShowSpheres,
    sectionMode: surfaceSectionMode,
    rayPoint: surfaceRayPoint,
    sliceZ: surfaceSliceZ,
    tiltDeg: surfaceTiltDeg,
    highlightPart: surfaceHighlightPart,
    sweepSwapped: surfaceSweepSwapped,
    studentOverlay: mode === 'student' ? surfaceStudentOverlay : null,
  } : undefined
  const onInteract = useCallback(() => {
    setActiveView(null)
    setAutoRotate(false)
    setCanvasInteracted(true)
    setGestureHintVisible(false)
    markGestureHintSeen()
    if (gestureHintTimer.current !== null) {
      window.clearTimeout(gestureHintTimer.current)
      gestureHintTimer.current = null
    }
  }, [])
  const closeOnboarding = useCallback(() => {
    setOnboardingOpen(false)
    markOnboardingCompleted()
    if (!hasSeenGestureHint()) {
      setGestureHintVisible(true)
      if (gestureHintTimer.current !== null) window.clearTimeout(gestureHintTimer.current)
      gestureHintTimer.current = window.setTimeout(() => {
        gestureHintTimer.current = null
        setGestureHintVisible(false)
        markGestureHintSeen()
      }, 6500)
    }
  }, [])
  const openOnboarding = useCallback(() => {
    setHistoryOpen(false)
    setCanvasInteracted(false)
    setGestureHintVisible(false)
    setOnboardingOpen(true)
  }, [])
  function resetPresentation(initialLevel: GuideLevel = 1){setAutoRotate(false);setFeedback('');setActiveView('reset');setTutorLevel(initialLevel);setTeacherLevel(1);setDrawing(false);setStudentLines([]);setStudentNormal(null);setConstructionEvent(null);setLineNotice(null);setClearToken(n=>n+1)}
  const closeHistory = useCallback((restoreFocus = true) => {
    setHistoryOpen(false)
    if (restoreFocus) document.getElementById('history-toggle')?.focus()
  }, [])
  const commitHistory = useCallback((entries: ProblemHistoryEntry[]) => {
    historyRef.current = entries
    setHistory(entries)
    writeProblemHistory(entries)
  }, [])
  const saveGuide = useCallback((id: string, guide: HistoryGuide) => {
    const entries = historyRef.current
    const entry = entries.find(item => item.kind !== 'surface' && item.id === id)
    if (!entry || entry.kind === 'surface') return
    const next = guide.level === 1 && !guide.turns.length ? undefined : guide
    if (JSON.stringify(entry.guide) === JSON.stringify(next)) return
    commitHistory(entries.map(item => item === entry ? { ...entry, guide: next } : item))
  }, [commitHistory])
  const saveSurfaceGuide = useCallback((id: string, guide: SurfaceHistoryGuide) => {
    const entries = historyRef.current
    const entry = entries.find(item => item.kind === 'surface' && item.id === id)
    if (!entry || entry.kind !== 'surface') return
    const next = !guide.turns.length ? undefined : guide
    if (JSON.stringify(entry.surfaceGuide) === JSON.stringify(next)) return
    commitHistory(entries.map(item => item === entry ? { ...entry, surfaceGuide: next } : item))
  }, [commitHistory])
  function chooseWorkspace(next: Workspace) {
    setQueuedImport(null)
    setSurfaceQueuedImport(null)
    controller.selectWorkspace(next)
    if (next !== workspace) {
      cancelSubQuestionCompile()
      const found = next === 'modeling' && primaryQuestionView ? historyRef.current.find(item => item.kind !== 'surface' && item.id === activeHistoryId) : undefined
      const guide = found?.kind !== 'surface' ? found?.guide : undefined
      setSavedGuide(guide)
      resetPresentation(guide?.level)
    }
    if (next === 'modeling') setPanelOpen(true)
    else if (next === 'surface') {
      if (next !== workspace) syncSurfaceControls(aiSurfaceDsl)
      setDrawing(false); setLineNotice(null); setPanelOpen(!mobile)
    } else if (next === 'library') {
      if (next !== workspace && libraryKind === 'surface') {
        syncSurfaceControls(librarySurfacePreset.dsl)
        setDrawing(false); setLineNotice(null)
      }
      if (mobile) setPanelOpen(false)
    }
  }
  function syncSurfaceControls(dsl: SurfaceDSL) {
    setSurfaceParam(dsl.parameter.initial)
    setSurfaceRayPoint(null)
    setSurfaceSliceZ(null)
    setSurfaceTiltDeg(null)
    setSurfaceHighlightPart('none')
    setSurfaceRevealBounds(false)
    setSurfaceSweepSwapped(false)
    setSurfaceStudentOverlay(null)
    setSurfaceTeacherStep(1)
    if (dsl.kind === 'integral_region') {
      setSurfaceDemoMode(dsl.defaultDemoMode)
      setSurfaceShowProjection(true)
    } else if (dsl.kind === 'general_revolution') {
      setSurfaceSectionMode(dsl.defaultSectionMode ?? 'disk')
    } else {
      setSurfaceSectionMode(dsl.sectionPlane?.mode ?? 'horizontal')
      setSurfaceTiltDeg(dsl.sectionPlane?.tiltDeg ?? null)
      setSurfaceShowSpheres(Boolean(dsl.showInscribedSphere || dsl.showCircumscribedSphere))
    }
    setSurfaceGridMode('auto')
    setActiveView('reset')
    setFeedback('')
  }
  function loadAiSurfaceScene(dsl: SurfaceDSL, statementText?: string, diagramNotes?: string) {
    setAiSurfaceId(`ai-surf-${++surfaceSeq.current}`)
    setAiSurfaceDsl(dsl)
    syncSurfaceControls(dsl)
    if (statementText !== undefined) setSurfaceDraft({ text: statementText, diagramNotes })
  }
  function chooseLibrarySurfacePreset(item: SurfacePresetItem) {
    setQueuedImport(null)
    cancelSubQuestionCompile()
    setLibraryKind('surface')
    setLibrarySurfacePreset(item)
    setLibrarySurfaceId(`lib-surf-${++surfaceSeq.current}`)
    syncSurfaceControls(item.dsl)
    setDrawing(false)
    setLineNotice(null)
    if (workspace !== 'library') controller.selectWorkspace('library')
  }
  function applyCompiledSurface(nextDsl: SurfaceDSL, statement: string, diagramNotes?: string) {
    loadAiSurfaceScene(nextDsl)
    setSurfaceDraft({ text: statement, diagramNotes })
    setSavedSurfaceGuide(undefined)
    const result = saveSurfaceProblem(historyRef.current, nextDsl, statement, diagramNotes)
    setActiveSurfaceHistoryId(result?.saved.id)
    if (result) commitHistory(result.entries)
  }
  function applySurfaceDirectives(next: SurfaceGuideDirectives, label?: string) {
    if (next.demoMode) setSurfaceDemoMode(next.demoMode)
    if (next.sectionMode) setSurfaceSectionMode(next.sectionMode)
    if (typeof next.setParamValue === 'number' && Number.isFinite(next.setParamValue)) {
      setSurfaceParam(Math.min(activeSurfaceDsl.parameter.max, Math.max(activeSurfaceDsl.parameter.min, next.setParamValue)))
      if (next.rayPoint === undefined) setSurfaceRayPoint(null)
      if (next.sliceZ === undefined) setSurfaceSliceZ(null)
    }
    if (next.rayPoint !== undefined) setSurfaceRayPoint(next.rayPoint)
    if (next.sliceZ !== undefined) setSurfaceSliceZ(next.sliceZ)
    if (next.tiltDeg !== undefined) setSurfaceTiltDeg(next.tiltDeg)
    if (next.highlightPart !== undefined && next.highlightPart !== null) setSurfaceHighlightPart(next.highlightPart)
    if (typeof next.toggleProjection === 'boolean') setSurfaceShowProjection(next.toggleProjection)
    if (typeof next.toggleSpheres === 'boolean') setSurfaceShowSpheres(next.toggleSpheres)
    if (typeof next.toggleAxes === 'boolean') send({ toggleAxes: next.toggleAxes })
    if (next.cameraPreset) {
      setAutoRotate(false)
      setActiveView(next.cameraPreset)
      setSurfaceCameraToken(curr => ({ id: curr.id + 1, preset: next.cameraPreset! }))
    }
    if (label) setFeedback(label)
  }
  function quickImportSurfaceImage(file: File) {
    chooseWorkspace('surface')
    setPanelOpen(true)
    setSurfaceEditorFocusRevision(null)
    setSurfaceComposerExpanded(true)
    setSurfaceQueuedImport({ id: ++importSequence.current, file })
  }
  function quickNewSurfaceProblem() {
    chooseWorkspace('surface')
    setPanelOpen(true)
    setSurfaceDraft({ text: '' })
    setSurfaceComposerExpanded(true)
    setSurfaceEditorRevision(r => r + 1)
    setSurfaceEditorFocusRevision(surfaceEditorRevision + 1)
  }
  function choosePreset(id:PresetId){setQueuedImport(null);cancelSubQuestionCompile();setLibraryKind('polyhedron');controller.selectPreset(id);resetPresentation()}
  function quickImportImage(file: File) {
    chooseWorkspace('modeling')
    cancelSubQuestionCompile()
    setPanelOpen(true)
    setEditorFocusRevision(null)
    setDraft(current => ({ ...current, expanded: true }))
    setQueuedImport({ id: ++importSequence.current, file })
  }
  function quickNewProblem() {
    chooseWorkspace('modeling')
    cancelSubQuestionCompile()
    setPanelOpen(true)
    setDraft({ text: '', expanded: true })
    setEditorRevision(editorRevision + 1)
    setEditorFocusRevision(editorRevision + 1)
  }
  function switchModelingToSurface(statement: string, diagramNotes?: string, autoRouteNotice?: string) {
    cancelSubQuestionCompile()
    chooseWorkspace('surface')
    setMode('student')
    setPanelOpen(true)
    setSurfaceDraft({ text: statement, ...(diagramNotes ? { diagramNotes } : {}), ...(autoRouteNotice ? { autoRouteNotice } : {}) })
    setSurfaceComposerExpanded(true)
    setSurfaceEditorRevision(r => r + 1)
    setSurfaceQueuedCompile({ id: ++importSequence.current, statement, ...(diagramNotes ? { diagramNotes } : {}), ...(autoRouteNotice ? { autoRouteNotice } : {}) })
  }
  function changeMode(next:TeachingMode){
    setMode(next)
    setFeedback('')
    if (next === 'teacher') { setSurfaceStudentOverlay(null); setStudentNormal(null); if (!mobile) setPanelOpen(true); setDraft(current => ({ ...current, expanded: false })) }
    if(next==='student'&&normals)send({toggleNormals:false})
  }
  function setView(view:CameraView){
    setAutoRotate(false);setActiveView(view)
    if (surfaceActive) { setSurfaceCameraToken(current => ({ id: current.id + 1, preset: view })); if (view === 'reset') setFeedback(''); return }
    send({cameraPreset:view,...(view==='reset'?{drawAuxLines:[],highlightPoints:[],highlightFaces:[],highlightCustomPlanes:[],showCompletionBox:false}:{})});if(view==='reset')setFeedback('')
  }
  function demonstrate(step: GuideStep) {
    controller.cancel()
    setAutoRotate(false)
    setActiveView(step.directive.cameraPreset ?? 'demo')
    if (mode === 'teacher') setTeacherLevel(step.level)
    else setTutorLevel(step.level)
    setFeedback(step.title)
    send({ highlightFaces: [], highlightCustomPlanes: [], ...step.directive, ...(mode === 'student' ? { toggleNormals: false } : {}) })
  }
  function demonstrateAi(reply: PedagogyJson, stage = false) {
    try {
      send(toDirectorDirective(reply, model, stage))
      if (reply.directives.cameraPreset) { setAutoRotate(false); setActiveView(reply.directives.cameraPreset) }
      if (!stage) { setTutorLevel(reply.scaffoldLevel); setFeedback(reply.actionLabel) }
      return true
    } catch {
      if (!stage) setLineNotice({valid:false,text:'场景中的交点已变化，请按当前参数重新选点或提问。'})
      return false
    }
  }
  function reconstruct(dsl: SceneDSL, statement: string, diagramNotes?: string) {
    controller.reconstruct(dsl)
    cancelSubQuestionCompile()
    setSubQuestionScenes(initialSubQuestionScenes(dsl, diagramNotes))
    resetPresentation()
    setSavedGuide(undefined)
    const result = saveProblem(historyRef.current, dsl, statement, diagramNotes)
    setActiveHistoryId(result?.saved.id)
    if (result) commitHistory(result.entries)
  }
  function cancelSubQuestionCompile() {
    subQuestionFlight.current?.abort()
    subQuestionFlight.current = null
    setCompilingSubQuestion(undefined)
    setSubQuestionProgress(null)
    setSubQuestionError(undefined)
  }
  function editDraft(next: ModelingDraft) {
    if (next.text !== draft.text) cancelSubQuestionCompile()
    setDraft(next)
  }
  function showSubQuestionScene(scenes: SubQuestionScenes, index: number, dsl: SceneDSL) {
    controller.reconstruct(dsl)
    const cache = new Map(scenes.cache).set(index, dsl)
    setSubQuestionScenes({ ...scenes, cache, activeIndex: index })
    const found = index === scenes.primaryIndex ? historyRef.current.find(entry => entry.kind !== 'surface' && entry.id === activeHistoryId) : undefined
    const guide = found?.kind !== 'surface' ? found?.guide : undefined
    setSavedGuide(guide)
    resetPresentation(guide?.level)
  }
  function selectSubQuestion(index: number) {
    const dsl = subQuestionViews?.cache.get(index)
    if (!subQuestionViews || !dsl || index === subQuestionViews.activeIndex) return
    cancelSubQuestionCompile()
    showSubQuestionScene(subQuestionViews, index, dsl)
  }
  async function rebuildSubQuestion(index: number) {
    const scenes = subQuestionViews, parent = scenes?.cache.get(scenes.primaryIndex), plan = parent?.pedagogyPlan
    const scope = plan?.subQuestionScopes?.find(item => item.index === index), task = plan?.subQuestions?.[index]
    if (!scenes || !parent || !task || !scope?.independentGeometry || scenes.cache.has(index) || subQuestionFlight.current) return false
    const scoped = modeledProblemText(parent.statement, index)
    const focusedStatement = scoped === parent.statement ? [plan?.sharedStem, task].filter(Boolean).join('\n') : scoped
    const flight = new AbortController()
    const startedAt = Date.now()
    subQuestionFlight.current = flight
    setCompilingSubQuestion(index)
    setSubQuestionProgress({ elapsedSec: 0 })
    setSubQuestionError(undefined)
    const tick = window.setInterval(() => {
      if (flight.signal.aborted || subQuestionFlight.current !== flight) return
      setSubQuestionProgress(curr => curr ? { ...curr, elapsedSec: Math.floor((Date.now() - startedAt) / 1000) } : null)
    }, 1000)
    try {
      const reply = await requestProblem(focusedStatement, flight.signal, scenes.diagramNotes, {
        onProgress: event => {
          if (flight.signal.aborted || subQuestionFlight.current !== flight) return
          const elapsedSec = Math.max(0, Math.floor((event.elapsedMs || (Date.now() - startedAt)) / 1000))
          setSubQuestionProgress(curr => ({ stage: event.stage ?? curr?.stage, elapsedSec }))
        },
      })
      if (flight.signal.aborted || subQuestionFlight.current !== flight) return false
      const result = reply.ok ? validateCompiledProblem(reply.sceneDsl, focusedStatement) : reply
      if (!result.ok) { setSubQuestionError({ index, message: result.message }); return true }
      showSubQuestionScene(scenes, index, restoreParentProblem(parent, result.sceneDsl, index))
      return true
    } catch {
      if (flight.signal.aborted || subQuestionFlight.current !== flight) return false
      setSubQuestionError({ index, message: '本问构型未通过几何校验，请核对条件后重试。' })
      return true
    } finally {
      window.clearInterval(tick)
      if (subQuestionFlight.current === flight) {
        subQuestionFlight.current = null
        setCompilingSubQuestion(undefined)
        setSubQuestionProgress(null)
      }
    }
  }
  function restoreProblem(entry: ProblemHistoryEntry, fromCover = false) {
    setQueuedImport(null)
    setSurfaceQueuedImport(null)
    const restored = validateHistoryEntry(entry)
    if (!restored) return
    if (restored.kind === 'surface') {
      controller.selectWorkspace('surface')
      cancelSubQuestionCompile()
      setSavedSurfaceGuide(restored.surfaceGuide)
      setActiveSurfaceHistoryId(restored.id)
      setSurfaceComposerExpanded(false)
      loadAiSurfaceScene(restored.surfaceDsl, restored.statement, restored.diagramNotes)
      setSurfaceDraft({ text: restored.statement, diagramNotes: restored.diagramNotes, feedback: { ok: true, text: '已从历史恢复 · 确定性校验通过', detail: restored.title } })
      setPanelOpen(!fromCover || !mobile)
      closeHistory(!fromCover)
      if (fromCover) { setMode('student'); enterWorkbench() }
      return
    }
    let dsl = restored.sceneDsl
    if (!dsl.pedagogyPlan?.subQuestionScopes?.some(scope => scope.modeled) && (splitNumberedProblem(restored.statement)?.subQuestions.length ?? 0) > 1) {
      try {
        const compiled = validateCompiledProblem(dsl, restored.statement)
        if (compiled.ok) dsl = compiled.sceneDsl
      } catch { /* Older scenes can still be restored with their original teaching plan. */ }
    }
    controller.reconstruct(dsl)
    cancelSubQuestionCompile()
    setSubQuestionScenes(initialSubQuestionScenes(dsl, restored.diagramNotes))
    resetPresentation(restored.guide?.level)
    setActiveHistoryId(restored.id)
    setSavedGuide(restored.guide)
    setPanelOpen(!fromCover || !mobile)
    setEditorRevision(revision => revision + 1)
    setDraft({ text: restored.statement, diagramNotes: restored.diagramNotes, expanded: false, feedback: { ok: true, text: '已从历史恢复 · 几何校验通过', detail: restored.title } })
    closeHistory(!fromCover)
    if (fromCover) { setMode('student'); enterWorkbench() }
  }
  function enterWorkbench() {
    rememberCoverView('workbench')
    setMetricsOpen(false)
    setViewState('workbench')
  }
  function enterModeling(nextMode: TeachingMode) {
    controller.selectWorkspace('modeling')
    const found = primaryQuestionView ? historyRef.current.find(entry => entry.kind !== 'surface' && entry.id === activeHistoryId) : undefined
    const guide = found?.kind !== 'surface' ? found?.guide : undefined
    setSavedGuide(guide)
    resetPresentation(guide?.level)
    setMode(nextMode)
    setPanelOpen(!mobile)
    if (nextMode === 'teacher') setDraft(current => ({ ...current, expanded: false }))
    send({ cameraPreset: 'reset', toggleAxes: nextMode === 'teacher', toggleNormals: false, highlightPoints: [], highlightFaces: [], highlightCustomPlanes: [], drawAuxLines: [], showCompletionBox: false })
    enterWorkbench()
  }
  function enterLibrary() {
    choosePreset('cube-mnp')
    setMode('student')
    setPanelOpen(!mobile)
    enterWorkbench()
  }
  function returnToCover() {
    setQueuedImport(null)
    rememberCoverView('cover')
    controller.cancel()
    cancelSubQuestionCompile()
    resetPresentation()
    setHistoryOpen(false)
    setOnboardingOpen(false)
    setGestureHintVisible(false)
    setViewState('cover')
  }
  function attemptLine(attempt:StudentAttempt){
    if(attempt.sceneId!==model.id)return
    const id=++studentSerial.current,next={...attempt,id}
    setStudentLines(lines=>[...lines.filter(line=>!(line.from===next.from&&line.to===next.to||line.from===next.to&&line.to===next.from)),{id,from:next.from,to:next.to}].slice(-30))
    setLineNotice({valid:attempt.result.valid,text:attempt.result.valid?`✅ ${attempt.result.explanation}`:`⚠ ${formatPointDisplay(next.from)}—${formatPointDisplay(next.to)} 未共同位于同一表面/截面，导师正在查看。`})
    if(!attempt.result.valid&&attempt.result.kind!=='coincident'){setPanelOpen(true);setConstructionEvent({attempt:next,model,axes,normals,session:controller.session})}
  }
  function clearStudentLines(){setStudentLines([]);setLineNotice(null);setClearToken(n=>n+1)}

  return <main className={`app-shell engine-workbench preset-workbench ${cover ? 'cover-view' : panelOpen ? 'panel-open' : 'panel-closed'}${historyOpen?' history-open':''}`} style={{ '--director-panel-width': `${panelWidth}px` } as CSSProperties} aria-label="立几智境互动几何实验室">
    <Viewport3D cover={cover} model={cover ? openingModel : model} axes={!cover && axes} normals={!cover && normals} showCanvasLabels={!cover && showCanvasLabels} autoRotate={autoRotate} panelOpen={!cover && panelOpen} directive={cover ? coverDirective : directive} onInteract={onInteract} drawing={!cover && !surfaceActive && drawing} studentLines={studentLines} constructionSession={controller.session} clearToken={clearToken} onStudentAttempt={attemptLine} surfaceView={surfaceView} surfaceCameraToken={surfaceCameraToken} studentNormal={!cover && !surfaceActive && mode === 'student' ? studentNormal : null}/>
    <CoverStage active={cover} recent={history[0]} onEnter={enterModeling} onLibrary={enterLibrary} onResume={entry => restoreProblem(entry, true)} onAbout={() => setAboutOpen(true)}/>
    {!cover && <div className="workbench-overlay" data-glass-layer>
    <HeaderIsland mobile={mobile} onCover={returnToCover} workspace={workspace} axes={axes} mode={mode} onMode={changeMode} onWorkspace={chooseWorkspace} onAxes={()=>send({toggleAxes:!axes})} historyOpen={historyOpen} historyCount={history.length} onHistory={()=>setHistoryOpen(open=>!open)} onboardingOpen={onboardingOpen} onOpenOnboarding={() => onboardingOpen ? closeOnboarding() : openOnboarding()}/>
    {historyOpen && <HistoryDrawer entries={history} onClose={closeHistory} onRestore={restoreProblem} onDelete={id=>commitHistory(historyRef.current.filter(entry=>entry.id!==id))} onClear={()=>commitHistory([])} onAbout={() => setAboutOpen(true)}/>}
    <CanvasGestureHint visible={gestureHintVisible && !onboardingOpen && !historyOpen} mobile={mobile}/>
    <OnboardingTour open={onboardingOpen} mobile={mobile} mode={mode} canvasInteracted={canvasInteracted} onClose={closeOnboarding} onComplete={closeOnboarding}/>
    <section className="scene-heading" aria-label="当前场景">
      {library && <nav className="preset-switcher liquid-glass" data-liquid-glass aria-label="经典母题切换">
        {classicGroups.map(group => <div className="preset-group" role="group" aria-label={group.label} key={group.label}>
          <span aria-hidden="true">{group.label}</span>
          <div className="preset-group-buttons">
            {group.presets.map(item => <button key={item.id} type="button" aria-pressed={libraryKind === 'polyhedron' && item.id === preset.id} onClick={() => choosePreset(item.id)}>{item.shortTitle}</button>)}
          </div>
        </div>)}
        <div className="preset-divider" role="separator" aria-hidden="true" />
        {surfaceClassicGroups.map(group => <div className="preset-group" role="group" aria-label={group.label} key={group.label}>
          <span aria-hidden="true">{group.label}</span>
          <div className="preset-group-buttons">
            {group.presets.map(item => <button key={item.id} type="button" aria-pressed={libraryKind === 'surface' && item.id === librarySurfacePreset.id} onClick={() => chooseLibrarySurfacePreset(item)}>{item.shortTitle}</button>)}
          </div>
        </div>)}
      </nav>}
      <h1><MathProse text={surfaceActive ? activeSurfaceDsl.title : model.title}/></h1>
      {axes&&<div className="coordinate-origin"><MathProse text={surfaceActive ? '原点 (0, 0, 0) · z 轴向上' : `原点 ${model.originName} · z 轴向上`}/></div>}
    </section>
    <div className={`scene-feedback ${feedback?'visible':''}`} role="status"><Sparkles size={13}/><span><MathProse text={feedback}/></span><ArrowUpRight size={13}/></div>
    {surfaceActive ? <SurfaceDock mobile={mobile} expanded={!mobile || metricsOpen} onToggle={() => setMetricsOpen(open => !open)} mode={mode} onVerify={() => changeMode('teacher')} dsl={activeSurfaceDsl} param={surfaceParam} onParam={value => { setSurfaceParam(value); setSurfaceRayPoint(null); setSurfaceSliceZ(null) }} demoMode={surfaceDemoMode} onDemoMode={m => { setSurfaceDemoMode(m); setSurfaceRayPoint(null); setSurfaceSliceZ(null); if (m === 'slice') setSurfaceSweepSwapped(false) }} gridMode={surfaceGridMode} onGridMode={setSurfaceGridMode} showProjection={surfaceShowProjection} onShowProjection={() => setSurfaceShowProjection(v => !v)} showSpheres={surfaceShowSpheres} onShowSpheres={() => setSurfaceShowSpheres(v => !v)} sectionMode={surfaceSectionMode} onSectionMode={setSurfaceSectionMode} rayPoint={surfaceRayPoint} sliceZ={surfaceSliceZ} tiltDeg={surfaceTiltDeg} onTiltDeg={v => setSurfaceTiltDeg(v)} highlightPart={surfaceHighlightPart} onClearHighlight={() => setSurfaceHighlightPart('none')} revealBounds={surfaceRevealBounds} onToggleRevealBounds={() => setSurfaceRevealBounds(v => !v)} sweepSwapped={surfaceSweepSwapped} onToggleSweepSwapped={() => { setSurfaceSweepSwapped(v => !v); setSurfaceRayPoint(null) }} onJumpSliceZ={(zValue, [hMin, hMax]) => { const frac = hMax > hMin ? Math.max(0, Math.min(1, (zValue - hMin) / (hMax - hMin))) : 0.5; setSurfaceParam(activeSurfaceDsl.parameter.min + (activeSurfaceDsl.parameter.max - activeSurfaceDsl.parameter.min) * frac); setSurfaceSliceZ(zValue) }}/>
      : <ParameterDock mobile={mobile} expanded={!mobile || metricsOpen} onToggle={() => setMetricsOpen(open => !open)} model={model} mode={mode} onVerify={()=>changeMode('teacher')} onChange={value=>{controller.setParameter(value);setStudentNormal(null);setFeedback('')}} onJump={value=>{send({setParamValue:value});setStudentNormal(null);setFeedback('')}} normals={normals} onNormals={()=>send({toggleNormals:!normals,toggleAxes:true})}/>}
    {!surfaceActive && model.sphere?.completionBox&&<button type="button" className="completion-shortcut" onClick={()=>{setPanelOpen(true);demonstrate(preset.steps[1])}}><Box size={13}/>补全长方体 · 高亮直径</button>}
    <CameraDock mobile={mobile} activeView={activeView} autoRotate={autoRotate} onView={setView} onRotate={()=>{setAutoRotate(current=>!current);setActiveView(null)}} showCanvasLabels={showCanvasLabels} onCanvasLabels={()=>setShowCanvasLabels(current=>!current)} drawing={drawing} hideDrawing={surfaceActive} onDrawing={()=>{controller.cancel();setAutoRotate(false);setDrawing(v=>!v);setClearToken(n=>n+1)}} onClear={clearStudentLines}/>
    {lineNotice&&<div className={`student-line-notice ${lineNotice.valid?'valid':'invalid'}`} role="status">{lineNotice.text}<button type="button" aria-label="关闭连线提示" onClick={()=>setLineNotice(null)}>×</button></div>}
    {surfaceActive ? <SurfaceLabPanel mobile={mobile} open={panelOpen} onToggle={()=>setPanelOpen(current=>!current)} width={panelWidth} maxWidth={panelMaxWidth} preferredWidth={preferredWidth} onWidth={width => setPreferredWidth(clampDirectorPanelWidth(width, viewportWidth))} mode={mode} teacherStep={surfaceTeacherStep} onTeacherStep={setSurfaceTeacherStep} surfaceId={activeSurfaceId} dsl={activeSurfaceDsl} param={surfaceParam} demoMode={surfaceDemoMode} sectionMode={surfaceSectionMode} showProjection={surfaceShowProjection} showSpheres={surfaceShowSpheres} axes={axes} rayPoint={surfaceRayPoint} tiltDeg={surfaceTiltDeg} highlightPart={surfaceHighlightPart} draft={surfaceDraft} composerExpanded={surfaceComposerExpanded} onComposerExpanded={setSurfaceComposerExpanded} editorRevision={surfaceEditorRevision} focusEditor={surfaceEditorFocusRevision === surfaceEditorRevision} queuedImport={surfaceQueuedImport} onConsumeImport={consumeSurfaceImport} queuedCompile={surfaceQueuedCompile} onConsumeCompile={consumeSurfaceCompile} onQuickImportImage={quickImportSurfaceImage} onQuickNewProblem={quickNewSurfaceProblem} onDraft={setSurfaceDraft} onCompileSuccess={applyCompiledSurface} onApplyDirectives={applySurfaceDirectives} historyId={isSurfaceLibrary ? undefined : activeSurfaceHistoryId} savedGuide={isSurfaceLibrary ? undefined : savedSurfaceGuide} onSaveGuide={saveSurfaceGuide} revealBounds={surfaceRevealBounds} onRevealBounds={setSurfaceRevealBounds} studentOverlay={surfaceStudentOverlay} onStudentOverlay={setSurfaceStudentOverlay} libraryMode={isSurfaceLibrary}/>
      : <DirectorPanel mobile={mobile} model={model} axes={axes} normals={normals} mode={mode} level={level} preset={preset} session={controller.session} modeling={modeling} draft={draft} editorRevision={editorRevision} onDraft={editDraft} open={panelOpen} onToggle={()=>setPanelOpen(current=>!current)} width={panelWidth} maxWidth={panelMaxWidth} preferredWidth={preferredWidth} onWidth={width => setPreferredWidth(clampDirectorPanelWidth(width, viewportWidth))} directiveId={directive.id} onDemonstrate={demonstrate} onAiDemonstrate={demonstrateAi} onReconstruct={reconstruct} constructionEvent={constructionEvent}
      queuedImport={queuedImport} onConsumeImport={consumeImport} onQuickImportImage={quickImportImage} onQuickNewProblem={quickNewProblem} focusEditor={editorFocusRevision === editorRevision}
      subQuestionViews={subQuestionViews} compilingSubQuestion={compilingSubQuestion} subQuestionProgress={subQuestionProgress} subQuestionError={subQuestionError} onSelectSubQuestion={selectSubQuestion} onRebuildSubQuestion={rebuildSubQuestion} onCancelSubQuestionRebuild={cancelSubQuestionCompile}
      historyId={modeling && primaryQuestionView ? activeHistoryId : undefined} savedGuide={modeling && primaryQuestionView ? savedGuide : undefined} onSaveGuide={saveGuide} studentNormal={studentNormal} onStudentNormal={setStudentNormal} onEnableAxes={() => send({ toggleAxes: true })} onHighlightTargetPlane={planeId => { if (planeId === 'plane1' || planeId === 'plane2') send({ highlightPlanes: [planeId] }) }} onSwitchToSurface={switchModelingToSurface}/>}
    </div>}
    {aboutOpen && <AboutModal onClose={() => setAboutOpen(false)}/>}
    {authOpen && <AccessCodeModal onSuccess={() => { setAuthOpen(false); setFeedback('口令验证成功，已解锁 AI 功能') }} onClose={() => setAuthOpen(false)}/>}
  </main>
}
export default App
