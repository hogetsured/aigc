import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { buildPresetScene, getPreset } from '../data/presets'
import type { PresetId } from '../data/presets'
import type { DirectorDirective } from '../engine/scenes'
import { validateDirective } from '../engine/validateDirective'
import { interpolateParameter } from '../engine/parameterAnimation'
import { buildSceneDSL, validateSceneDSL } from '../engine/sceneDsl'
import type { SceneDSL } from '../engine/sceneDsl'
import { compileLocalCustomProblem, TRAPEZOID_EXAMPLE } from '../../shared/customProblem'

export type Workspace = 'modeling' | 'surface' | 'library'

function safeDslValue(dsl: SceneDSL, candidate: number): number {
  if (dsl.geometry.type === 'custom_polyhedron' && !dsl.movingPoint) return 0
  return Number.isFinite(candidate)
    ? Math.min(dsl.parameter.max, Math.max(dsl.parameter.min, candidate))
    : dsl.parameter.initial
}

const openingProblem = compileLocalCustomProblem(TRAPEZOID_EXAMPLE)
if (!openingProblem.ok) throw new Error(openingProblem.message)
const openingScene = openingProblem.sceneDsl
export const openingModel = buildSceneDSL(openingScene, openingScene.parameter.initial)

export function useDirectorController() {
  const [workspace, setWorkspace] = useState<Workspace>('modeling')
  const [presetId, setPresetId] = useState<PresetId>('cube-mnp')
  const [value, setValue] = useState(openingScene.parameter.initial)
  const [modeledScene, setModeledScene] = useState(openingScene)
  const [session, setSession] = useState(0)
  const [axes, setAxes] = useState(false)
  const [normals, setNormals] = useState(false)
  const [directive, setDirective] = useState<DirectorDirective>({ id: 0, cameraPreset: 'reset', showCompletionBox: false })
  const model = useMemo(() => {
    if (workspace === 'library') {
      const def = getPreset(presetId)
      const clamped = Number.isFinite(value)
        ? Math.min(def.parameter.max, Math.max(def.parameter.min, value))
        : def.parameter.default
      return buildPresetScene(presetId, clamped)
    }
    return buildSceneDSL(modeledScene, safeDslValue(modeledScene, value))
  }, [workspace, presetId, value, modeledScene])
  const preset = model.customDefinition ?? getPreset(presetId)
  const frame = useRef(0), current = useRef(openingScene.parameter.initial), serial = useRef(0)
  const modeledValue = useRef(openingScene.parameter.initial)
  const cancel = useCallback(() => cancelAnimationFrame(frame.current), [])
  useEffect(() => cancel, [cancel])

  const setParameter = useCallback((next: number) => {
    cancel()
    if (!Number.isFinite(next)) return
    current.current = Math.min(preset.parameter.max, Math.max(preset.parameter.min, next))
    setValue(current.current)
  }, [cancel, preset])
  const send = useCallback((next: Omit<DirectorDirective, 'id'>) => {
    const command = validateDirective({ ...next, id: ++serial.current }, model)
    if (typeof command.toggleAxes === 'boolean') setAxes(command.toggleAxes)
    if (typeof command.toggleNormals === 'boolean') setNormals(command.toggleNormals)
    if (typeof command.setParamValue === 'number') {
      cancel()
      const from = current.current, to = command.setParamValue, start = performance.now(), duration = command.durationMs ?? 1200
      const { min, max } = model.parameter
      const step = (now: number) => {
        const { value, complete } = interpolateParameter(from, to, now - start, duration, min, max)
        current.current = value
        setValue(value)
        if (!complete) frame.current = requestAnimationFrame(step)
      }
      frame.current = requestAnimationFrame(step)
    }
    setDirective(command)
  }, [cancel, model])
  const resetScene = useCallback((next: typeof model, initial: number, presentation?: Omit<DirectorDirective, 'id'>) => {
    const command = validateDirective({ id: ++serial.current, cameraPreset: 'reset', highlightPoints: [], highlightCustomPlanes: [], drawAuxLines: [], showCompletionBox: false, ...presentation }, next)
    cancel()
    current.current = initial
    setValue(initial)
    setSession(previous => previous + 1)
    setAxes(command.toggleAxes ?? false)
    setNormals(command.toggleNormals ?? false)
    setDirective(command)
  }, [cancel])
  const selectPreset = useCallback((id: PresetId, requestedValue?: number, presentation?: Omit<DirectorDirective, 'id'>) => {
    const selected = getPreset(id), initial = requestedValue ?? selected.parameter.default
    if (workspace === 'modeling') modeledValue.current = current.current
    resetScene(buildPresetScene(id, initial), initial, presentation)
    setPresetId(id)
    setWorkspace('library')
  }, [resetScene, workspace])
  const selectWorkspace = useCallback((next: Workspace) => {
    if (next === 'library' && workspace !== 'library') selectPreset(presetId)
    if (next === 'modeling' && workspace !== 'modeling') {
      const initial = safeDslValue(modeledScene, modeledValue.current)
      resetScene(buildSceneDSL(modeledScene, initial), initial)
      setWorkspace('modeling')
    }
    if (next === 'surface' && workspace !== 'surface') {
      if (workspace === 'modeling') modeledValue.current = current.current
      cancel()
      const safe = safeDslValue(modeledScene, modeledValue.current)
      current.current = safe
      setValue(safe)
      setWorkspace('surface')
    }
  }, [cancel, modeledScene, presetId, resetScene, selectPreset, workspace])
  const reconstruct = useCallback((input: SceneDSL) => {
    const dsl = validateSceneDSL(input)
    const next = buildSceneDSL(dsl, dsl.parameter.initial)
    resetScene(next, dsl.parameter.initial)
    modeledValue.current = dsl.parameter.initial
    setModeledScene(dsl)
    setWorkspace('modeling')
  }, [resetScene])
  return { model, preset, workspace, session, selectPreset, selectWorkspace, reconstruct, axes, normals, directive, setParameter, send, cancel }
}
