import { ArrowLeftRight, ArrowRight, Axis3D, Box, ChevronDown, ChevronUp, CircleHelp, GraduationCap, History, Maximize, Orbit, Package, PencilLine, Presentation, RotateCcw, ScanLine, ShieldCheck, Sparkles, Tags } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import type { CameraView } from './Viewport3D'
import type { Measurement, PresetSceneModel } from '../data/presets'
import { relativeCoordinates } from '../engine/geometryEngine'
import type { Vec3 } from '../engine/geometryEngine'
import { formatExactCoordinateLatex, formatExactNumberLatex, recognizeExactValue } from '../engine/exactMath'
import { MathProse } from './MathMessage'
import { MathText } from './MathText'
import type { Workspace } from '../hooks/useDirectorController'

export type TeachingMode = 'student' | 'teacher'
const workspaces = [
  { id: 'modeling', label: 'AI 凸多面体建模', mobileLabel: 'AI 多面体', icon: Sparkles },
  { id: 'surface', label: 'AI 曲面/重积分建模', mobileLabel: 'AI 曲面', icon: Orbit },
  { id: 'library', label: '经典母题库', mobileLabel: '母题库', icon: Package },
] as const

interface HeaderProps {
  mobile: boolean
  onCover: () => void
  workspace: Workspace
  axes: boolean
  mode: TeachingMode
  onMode: (mode: TeachingMode) => void
  onWorkspace: (workspace: Workspace) => void
  onAxes: () => void
  historyOpen: boolean
  historyCount: number
  onHistory: () => void
  onboardingOpen: boolean
  onOpenOnboarding: () => void
}

export function HeaderIsland({ mobile, onCover, workspace, axes, mode, onMode, onWorkspace, onAxes, historyOpen, historyCount, onHistory, onboardingOpen, onOpenOnboarding }: HeaderProps) {
  return <header className="topbar floating-island liquid-glass glass-capsule" data-liquid-glass>
    <div className="brand-cluster">
      <button id="return-to-cover" className="brand" type="button" title="返回封面" aria-label="返回立几智境封面" onClick={onCover}>
        <Box className="brand-mark" size={26} strokeWidth={1.35} aria-hidden="true"/>
        <strong>立几智境</strong>
      </button>
      <button id="history-toggle" className="history-toggle" type="button" aria-label="历史题目" aria-expanded={historyOpen} aria-controls={historyOpen ? 'problem-history' : undefined} onClick={onHistory}>
        <History size={15} aria-hidden="true"/><span>历史</span>{historyCount > 0 && <small>{historyCount}</small>}
      </button>
    </div>
    <nav className={`scenario-tabs${mobile ? ' liquid-glass glass-capsule' : ''}`} data-liquid-glass={mobile ? '' : undefined} data-tour-target="workspaces" aria-label="主要入口">
      {workspaces.map(({ id, label, mobileLabel, icon: Icon }) => <button key={id} type="button" className={`scenario-tab ${workspace === id ? 'selected' : ''}`} aria-pressed={workspace === id} onClick={() => onWorkspace(id)}>
        <Icon size={15} aria-hidden="true"/>
        <span>{mobile ? mobileLabel : label}</span>
      </button>)}
    </nav>
    <div className="header-actions">
      <button
        type="button"
        className={`role-switch ${mode === 'teacher' ? 'is-teacher' : ''}`}
        data-tour-target="role-switch"
        title={mode === 'teacher' ? '当前为教师端，点击切换至学生辅导' : '当前为学生端，点击切换至教师演示'}
        aria-label={mode === 'teacher' ? '当前教师端，点击切换至学生辅导' : '当前学生端，点击切换至教师演示'}
        onClick={() => onMode(mode === 'teacher' ? 'student' : 'teacher')}
      >
        {mode === 'teacher' ? <Presentation size={14} aria-hidden="true" /> : <GraduationCap size={14} aria-hidden="true" />}
        <span>{mode === 'teacher' ? '教师端' : '学生端'}</span>
        <ArrowLeftRight className="role-switch-arrows" size={12} aria-hidden="true" />
      </button>
      <button className={`axes-toggle ${axes ? 'is-on' : ''}`} type="button" role="switch" aria-label="空间建系 XYZ" aria-checked={axes} onClick={onAxes}>
        <Axis3D size={15} /><span>{!mobile && '空间建系 '}<b>XYZ</b></span><span className="toggle-track"><i /></span>
      </button>
      <button
        type="button"
        className={`guide-help-button${onboardingOpen ? ' active' : ''}`}
        aria-label="使用引导"
        aria-expanded={onboardingOpen}
        title="使用引导"
        onClick={onOpenOnboarding}
      >
        <CircleHelp size={15} aria-hidden="true" />
      </button>
    </div>
  </header>
}

function ParameterSlider({ model, onChange }: { model: PresetSceneModel; onChange: (value: number) => void }) {
  const { parameter, value } = model
  const progress = (value - parameter.min) / (parameter.max - parameter.min) * 100
  const changePointer = (raw: number) => onChange(Math.min(parameter.max,Math.max(parameter.min,Number((parameter.min+Math.round((raw-parameter.min)/parameter.step)*parameter.step).toFixed(9)))))
  const reading = recognizeExactValue(value, { unit: parameter.unit })
  const display = reading.exact ? reading.unicode : `${Number(value.toFixed(parameter.unit === '°' ? 1 : 3))}${parameter.unit}`
  return <>
    <div className="slider-row"><label htmlFor="point-parameter" className="sr-only">{parameter.label} {parameter.symbol}</label>
      <input id="point-parameter" className="glow-slider" type="range" min={parameter.min} max={parameter.max} step="any" value={value} aria-valuetext={display} style={{ '--progress': `${progress}%` } as CSSProperties} onChange={event=>changePointer(Number(event.target.value))} onKeyDown={event=>{const offsets:Record<string,number>={ArrowRight:parameter.step,ArrowUp:parameter.step,ArrowLeft:-parameter.step,ArrowDown:-parameter.step,PageUp:(parameter.max-parameter.min)/10,PageDown:-(parameter.max-parameter.min)/10};if(event.key==='Home'||event.key==='End'){event.preventDefault();onChange(event.key==='Home'?parameter.min:parameter.max)}else if(event.key in offsets){event.preventDefault();changePointer(value+offsets[event.key])}}} />
      <output htmlFor="point-parameter" className="parameter-value" title={`${value.toFixed(12)}${parameter.unit}`}>{reading.exact ? <MathText>{reading.latex}</MathText> : <MathProse text={display}/>}</output>
    </div>
    <div className="range-labels"><span><MathProse text={`${parameter.min}${parameter.unit}`}/></span><span><MathProse text={`${parameter.max}${parameter.unit}`}/></span></div>
  </>
}

function ParameterStops({ model, onJump, hideExtrema = false }: { model: PresetSceneModel; onJump: (value: number) => void; hideExtrema?: boolean }) {
  const stops = hideExtrema ? model.stops.filter(stop => stop.value === model.parameter.min || stop.value === model.parameter.max) : model.stops
  if (!stops.length) return null
  return <div className="critical-stops" aria-label="临界参数演示">
    {stops.map(stop => {
      const reading = recognizeExactValue(stop.value, { unit: model.parameter.unit })
      return <button key={stop.value} type="button" aria-pressed={Math.abs(model.value - stop.value) < 1e-8} onClick={() => onJump(stop.value)}><span>{reading.exact ? <MathText>{reading.latex}</MathText> : <MathProse text={`${stop.display ?? stop.value}${model.parameter.unit}`}/>}</span><span className="critical-stop-label"><MathProse text={hideExtrema ? stop.label.replace(' · 取极值', '') : stop.label}/></span></button>
    })}
  </div>
}

function coordinateTooltip({ x, y, z }: Vec3) {
  return `(${x.toFixed(12)}, ${y.toFixed(12)}, ${z.toFixed(12)})`
}

function MeasurementReading({ item, digits, representative = false }: { item: Measurement; digits: number; representative?: boolean }) {
  const reading = formatExactNumberLatex(item.value, { unit: item.unit, digits: item.digits ?? digits })
  return <span className={representative ? 'measurement-representative' : undefined} title={representative ? '代表性构型示意读数，不代表原题唯一答案' : undefined}><span className="measurement-label"><MathProse text={item.label}/>{representative && <em className="measurement-rep-tag">示意值</em>}</span><b title={reading.tooltip}><MathText>{reading.latex}</MathText></b></span>
}

function isScaleDependentMeasurement(label: string, unit?: string) {
  return unit !== '°' && /(距离|体积|半径|直径|面积|周长|长度|边长)/.test(label)
}

function ClassicStatus({ model }: { model: PresetSceneModel }) {
  if (model.sphere && model.status.startsWith('R ')) {
    const reading = formatExactNumberLatex(model.sphere.radius)
    return <MathText>{`R${reading.latex}`}</MathText>
  }
  const foldingAngle = model.movingDihedral ? model.movingDihedral.angle?.dihedralDegrees : model.folding?.dihedralDegrees
  if (foldingAngle !== undefined) {
    const reading = formatExactNumberLatex(foldingAngle, { unit: '°', digits: model.movingDihedral ? 2 : 1 })
    return <MathText>{reading.exact ? reading.latex.slice(1) : reading.latex}</MathText>
  }
  return <MathProse text={model.status}/>
}

export function ParameterDock({ model, mode, mobile, expanded, onToggle, onVerify, onChange, onJump, normals, onNormals }: { model: PresetSceneModel; mode: TeachingMode; mobile: boolean; expanded: boolean; onToggle: () => void; onVerify: () => void; onChange: (value: number) => void; onJump: (value: number) => void; normals: boolean; onNormals: () => void }) {
  const teacher = mode === 'teacher'
  const disclosure = (title: ReactNode) => <button type="button" className="parameter-disclosure" aria-expanded={expanded} onClick={onToggle}><span>{title}</span><ChevronUp size={16} aria-hidden="true"/></button>
  const coordinates = (names: readonly string[], digits: number) => <div className="dock-coordinates" aria-label={teacher ? '全顶点与构造点坐标' : '关键点实时坐标'}>{names.map(n => {
    const point = relativeCoordinates(model.points[n], model.origin)
    return <span key={n} title={coordinateTooltip(point)}><MathText>{formatExactCoordinateLatex(n, point, digits)}</MathText></span>
  })}</div>
  if (model.custom) {
    const representative = model.sceneDsl?.geometry.type === 'custom_polyhedron' && model.sceneDsl.geometry.representative
    const assumptions = model.sceneDsl?.geometry.type === 'custom_polyhedron' ? model.sceneDsl.geometry.assumptions : []
    const verifiedFacts = model.sceneDsl?.geometry.type === 'custom_polyhedron' ? (model.sceneDsl.geometry.verifiedFacts ?? []) : []
    const hasNonScaleAssumption = assumptions.some(note => /(投影|顶点|位置|角度|夹角|垂直|高|标号)/.test(note))
    return <section className={`parameter-dock metric-dock floating-island liquid-glass${expanded ? '' : ' dock-collapsed'}`} data-liquid-glass aria-label="当前空间度量读数面板">
    {mobile && disclosure(teacher ? '确定性引擎精确验算单' : '当前空间度量')}
    {expanded && <>
    {!mobile && <div className="parameter-heading">
      <span>{teacher ? '确定性引擎精确验算单' : '当前空间度量'}</span>
    </div>}
    {!teacher && <div className="metric-toolbar"><span className="spoiler-badge">探究中隐藏终值 · 防剧透</span><button className="verify-link" type="button" onClick={onVerify}>核对精确值 <ArrowRight size={12}/></button></div>}
    <div className="metric-task-label"><MathProse text={!teacher && model.custom.perpendicularKind ? `${model.custom.perpendicularKind}垂直探究` : model.status}/></div>
    {(model.custom.plane1 || model.custom.plane2) && <div className="dock-inline-legend target-legend" aria-label="目标平面图例">
      {model.custom.plane1 && <span><i className="legend-cyan"/><span><MathProse text={model.custom.plane1.label}/></span></span>}
      {model.custom.plane2 && <span><i className="legend-amber"/><span><MathProse text={model.custom.plane2.label}/></span></span>}
    </div>}
    {model.custom.circumsphere && <div className="dock-inline-legend" aria-label="外接球图例"><span><i className="legend-cyan"/><span>外接球</span></span><span><i className="legend-indigo"/><span>参考截圆</span></span></div>}
    {model.parameter.symbol && <><div className="parameter-status"><span><MathProse text={`${model.parameter.label} ${model.parameter.symbol}`}/></span><span><MathProse text={model.parameter.location}/></span></div><ParameterSlider model={model} onChange={onChange}/><ParameterStops model={model} onJump={onJump} hideExtrema={!teacher}/></>}
    {representative && <div className="representative-note" role="alert"><b>{hasNonScaleAssumption ? '代表性构型 · 含补全假设，数值不代表原题唯一答案' : '代表性尺度构型 · 角度唯一，长度/距离/体积随假设缩放'}</b>{assumptions.map((note, index) => <p key={index}><MathProse text={note}/></p>)}</div>}
    {teacher && <>
      {(model.custom.plane1 || model.custom.plane2) && <div className="normal-readouts">{[model.custom.plane1, model.custom.plane2].map((plane, i) => plane && <div key={i}><span><MathProse text={plane.label}/> · <MathText>{`\\vec{n}_{${i + 1}}`}</MathText></span><code title={coordinateTooltip(plane.normal)}><MathText>{formatExactCoordinateLatex('', plane.normal, 6)}</MathText></code></div>)}</div>}
      <div className="dock-measurements" aria-label="确定性空间度量">{model.measurements.map(item => <MeasurementReading key={item.label} item={item} digits={6} representative={Boolean(representative && (hasNonScaleAssumption || isScaleDependentMeasurement(item.label, item.unit)))}/>)}</div>
      <div className="verification-formula"><MathText>{model.formula}</MathText></div>
      {(model.custom.plane1 || model.custom.plane2) && <button type="button" className={`normal-toggle ${normals ? 'selected' : ''}`} aria-pressed={normals} onClick={onNormals}><Axis3D size={13}/>显示法向量箭头<span>{normals ? '已开启' : '关闭'}</span></button>}
      {verifiedFacts.length > 0 ? <details className="verified-facts-card">
        <summary><ShieldCheck size={12}/><span>已自动数值核验 {verifiedFacts.length} 项题设</span><ChevronDown size={12}/></summary>
        <div className="verified-facts-body">
          <div className="verified-facts-list">{verifiedFacts.map(fact => <span key={fact}><MathProse text={fact}/></span>)}</div>
          <p className="verified-facts-boundary">容差 1e-3 · 其余未列出的隐含条件请对照题干复核。</p>
        </div>
      </details> : <div className="verified-facts-empty">已通过闭合凸壳拓扑与目标核验（未匹配显式数值题设，请对照题干复核）</div>}
    </>}
    <div className="metric-details">
      {teacher && model.custom.perpendicularKind && <p className="metric-origin-note">残差核验适用于当前构型，一般性证明仍需题设关系。</p>}
      <div className="metric-origin-note"><MathProse text={`建系原点 ${model.originName}${teacher ? ' · 数值以双精度计算' : ''}`}/></div>
      {coordinates(teacher ? model.coordinateNames : [...new Set([model.originName, ...model.movingNames, ...(model.customTargets?.line ?? []), ...(model.customTargets?.hinge ?? []), ...(model.custom.circumsphere?.vertices ?? model.coordinateNames)])].filter(n => model.points[n]).slice(0, 6), teacher ? 6 : 4)}
    </div>
    </>}
  </section>
  }
  const parameter = model.parameter
  return <section className={`parameter-dock floating-island liquid-glass${expanded ? '' : ' dock-collapsed'}`} data-liquid-glass aria-label="动点参数控制">
    {mobile && disclosure(<><MathProse text={`${parameter.label} ${parameter.symbol}`}/> · <ClassicStatus model={model}/></>)}
    {expanded && <>
    {!mobile && <div className="parameter-heading"><span><span className="amber-dot" /><span><MathProse text={`${parameter.label} ${parameter.symbol}`}/></span></span><span className="live-indicator">确定性计算</span></div>}
    {parameter.min < parameter.max && <ParameterSlider model={model} onChange={onChange}/>}
    <div className="parameter-status"><span><i className="section-dot" />{model.kind === 'section' ? '当前截面' : model.kind === 'folding' ? parameter.symbol === 't' ? '动点二面角' : '折叠二面角' : '外接球'}：<b><ClassicStatus model={model}/></b></span><span><MathProse text={parameter.location}/></span></div>
    <div className={`dock-measurements${model.movingDihedral ? ' folding-measurements' : ''}`} aria-label="实时数学读数">{model.measurements.map(item => <MeasurementReading key={item.label} item={item} digits={4}/>)}</div>
    {coordinates(model.coordinateNames, 4)}
    <ParameterStops model={model} onJump={onJump}/>
    <div className="dock-inline-legend" aria-label="场景图例">{(model.kind==='section'?['真实截面',`动点 ${model.movingNames[0]??'P'}`]:model.kind==='folding'?['平面角扇形','动点轨迹']:['外接球','特征直角三角形','底面外接圆']).map((s,i)=><span key={s}><i className={['legend-cyan','legend-amber','legend-indigo'][i]}/><span><MathProse text={s}/></span></span>)}</div>
    {teacher && <div className="verification-formula" aria-label="当前母题验算公式"><MathText>{model.formula}</MathText></div>}
    </>}
  </section>
}

interface CameraProps {
  drawing: boolean
  hideDrawing?: boolean
  onDrawing: () => void
  onClear: () => void
  activeView: CameraView | null
  autoRotate: boolean
  showCanvasLabels: boolean
  onView: (view: CameraView) => void
  onRotate: () => void
  onCanvasLabels: () => void
}

export function CameraDock({ mobile, activeView, autoRotate, onView, onRotate, drawing, hideDrawing = false, onDrawing, onClear, showCanvasLabels, onCanvasLabels }: CameraProps & { mobile: boolean }) {
  const items = [
    { view: 'reset' as const, title: '重置视角', icon: RotateCcw },
    { view: 'front' as const, title: '正视', icon: ScanLine },
    { view: 'top' as const, title: '俯视', icon: Maximize },
    { view: 'iso' as const, title: '等轴测', icon: Box },
  ]
  return <nav className="camera-dock floating-island liquid-glass glass-capsule" data-liquid-glass data-tour-target="stage-tools" aria-label="相机视角控制">
    {items.map(({ view, title, icon: Icon }) => <button key={view} type="button" className={`camera-button tooltip-button ${activeView === view ? 'selected' : ''}`} aria-label={title} aria-pressed={activeView === view} onClick={() => onView(view)}>
      <Icon size={18} strokeWidth={1.6} /><span className="button-tooltip" role="tooltip">{title}</span>
    </button>)}
    <span className="camera-divider" />
    <button type="button" className={`camera-button tooltip-button ${autoRotate ? 'selected' : ''}`} aria-label="自动旋转" aria-pressed={autoRotate} onClick={onRotate}>
      <Orbit size={19} strokeWidth={1.6} /><span className="button-tooltip" role="tooltip">自动旋转{autoRotate ? ' · 已开启' : ''}</span>
    </button>
    <span className="camera-divider" />
    <button type="button" className={`camera-button tooltip-button ${showCanvasLabels ? 'selected' : ''}`} aria-label="图内坐标与标注" aria-pressed={showCanvasLabels} onClick={onCanvasLabels}>
      <Tags size={18} strokeWidth={1.6}/><span className="button-tooltip" role="tooltip">图内坐标与标注</span>
    </button>
    {!hideDrawing && <div className="student-tools liquid-glass glass-capsule" data-liquid-glass={mobile ? undefined : ''}><button type="button" className={`student-draw-toggle ${drawing?'selected':''}`} aria-label="试连辅助线" aria-pressed={drawing} onClick={onDrawing}><PencilLine size={14}/> <span>试连辅助线</span></button>
    {drawing&&<button type="button" className="student-clear-button" onClick={onClear}>清除自连线</button>}</div>}
  </nav>
}
