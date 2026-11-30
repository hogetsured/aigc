import { useMemo } from 'react'
import type { CSSProperties } from 'react'
import { ArrowRight, ChevronUp, Sparkles, X } from 'lucide-react'
import { solveGeneralRevolution, solveIntegralRegion, solveRevolutionSolid } from '../../shared/surfaceCompiler'
import type { SurfaceDSL } from '../../shared/surfaceCompiler'
import type { SurfaceHighlightPart } from '../../shared/surfaceGuide'
import { formatExactNumberLatex } from '../engine/exactMath'
import type { SurfaceDemoMode, SurfaceGridMode, SurfaceSectionMode } from '../engine/surfaceRenderer'
import { MathLabel, MathProse } from './MathMessage'
import { MathText } from './MathText'
import type { TeachingMode } from './ControlIslands'

interface SurfaceDockProps {
  mobile: boolean
  expanded: boolean
  onToggle: () => void
  mode: TeachingMode
  onVerify: () => void
  dsl: SurfaceDSL
  param: number
  onParam: (value: number) => void
  demoMode: SurfaceDemoMode
  onDemoMode: (mode: SurfaceDemoMode) => void
  gridMode: SurfaceGridMode
  onGridMode: (mode: SurfaceGridMode) => void
  showProjection: boolean
  onShowProjection: () => void
  showSpheres: boolean
  onShowSpheres: () => void
  sectionMode: SurfaceSectionMode
  onSectionMode: (mode: SurfaceSectionMode) => void
  rayPoint: [number, number] | null
  sliceZ: number | null
  tiltDeg: number | null
  onTiltDeg: (value: number) => void
  highlightPart: SurfaceHighlightPart
  onClearHighlight: () => void
  revealBounds: boolean
  onToggleRevealBounds: () => void
  sweepSwapped: boolean
  onToggleSweepSwapped: () => void
  onJumpSliceZ: (zValue: number, heightBounds: readonly [number, number]) => void
}

const highlightLabels: Record<SurfaceHighlightPart, string> = {
  none: '',
  upper: '上曲面边界',
  lower: '下曲面边界',
  projection: '投影区域 D',
  intersection: '交线与投影对应',
  axis_section: '轴截面几何',
  inscribed_sphere: '内切球切点与半径',
  circumscribed_sphere: '外接球半径',
  profile: '旋转生成母线',
}

function formatPiCompact(theta: number): string {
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

function MetricRow({ label, value, unit = '', digits = 5 }: { label: string; value: number; unit?: string; digits?: number }) {
  const reading = formatExactNumberLatex(value, { unit, digits })
  return <span><span className="measurement-label"><MathProse text={label}/></span><b title={reading.tooltip}><MathText>{reading.latex}</MathText></b></span>
}

function TextRow({ label, value }: { label: string; value: string }) {
  return <span><span className="measurement-label"><MathProse text={label}/></span><b>{value}</b></span>
}

export function SurfaceDock({
  mobile, expanded, onToggle, mode, onVerify, dsl, param, onParam,
  demoMode, onDemoMode, gridMode, onGridMode, showProjection, onShowProjection,
  showSpheres, onShowSpheres, sectionMode, onSectionMode,
  rayPoint, sliceZ, tiltDeg, onTiltDeg, highlightPart, onClearHighlight,
  revealBounds, onToggleRevealBounds, sweepSwapped, onToggleSweepSwapped, onJumpSliceZ,
}: SurfaceDockProps) {
  const teacher = mode === 'teacher'
  const min = dsl.parameter.min, max = dsl.parameter.max
  const safeParam = Number.isFinite(param) ? Math.min(max, Math.max(min, param)) : dsl.parameter.initial
  const integral = useMemo(
    () => dsl.kind === 'integral_region'
      ? solveIntegralRegion(dsl, safeParam, demoMode, {
        rayPoint: rayPoint ?? undefined,
        sliceZ: sliceZ ?? undefined,
        swapCartesianOrder: Boolean(sweepSwapped),
      })
      : null,
    [dsl, safeParam, demoMode, rayPoint, sliceZ, sweepSwapped],
  )
  const solid = useMemo(
    () => dsl.kind === 'revolution_solid'
      ? solveRevolutionSolid(dsl, safeParam, sectionMode === 'disk' ? 'horizontal' : sectionMode, { tiltDeg: tiltDeg ?? undefined })
      : null,
    [dsl, safeParam, sectionMode, tiltDeg],
  )
  const generalRev = useMemo(
    () => dsl.kind === 'general_revolution'
      ? solveGeneralRevolution(dsl, safeParam, sectionMode === 'axial' ? 'axial' : 'disk')
      : null,
    [dsl, safeParam, sectionMode],
  )
  const progress = max > min ? ((safeParam - min) / (max - min)) * 100 : 0
  const nextGrid = (): SurfaceGridMode => gridMode === 'auto' ? 'polar' : gridMode === 'polar' ? 'cartesian' : 'auto'
  const gridLabel = gridMode === 'auto' ? '自适应网格' : gridMode === 'polar' ? '极坐标网格' : '直角网格'
  const assumptions = dsl.symbolicAssumptions ?? []
  const effectiveTilt = tiltDeg ?? (dsl.kind === 'revolution_solid' ? dsl.sectionPlane?.tiltDeg ?? 30 : 30)

  return <section className={`parameter-dock metric-dock surface-dock floating-island liquid-glass${expanded ? '' : ' dock-collapsed'}`} data-liquid-glass aria-label="空间曲面与重积分度量面板">
    {mobile && <button type="button" className="parameter-disclosure" aria-expanded={expanded} onClick={onToggle}>
      <span>{teacher ? '确定性曲面验算单' : '曲面与定限探究'}</span><ChevronUp size={16} aria-hidden="true"/>
    </button>}
    {expanded && <>
      {!mobile && <div className="parameter-heading">
        <span>{teacher ? '确定性曲面 / 重积分验算单' : '曲面与定限探究'}</span>
      </div>}
      {assumptions.length > 0 && <div className="surface-assumption-chip" title="题干未给出具体数值，以下列示范参数生成三维图形，公式保持原符号表达">
        <span>示范参数：{assumptions.map(a => `${a.symbol}=${a.value}`).join('，')}</span>
      </div>}
      {highlightPart !== 'none' && <button type="button" className="surface-highlight-chip" onClick={onClearHighlight} title="点击清除当前三维高亮">
        <Sparkles size={11}/><span>高亮：{highlightLabels[highlightPart]}</span><X size={11}/>
      </button>}
      {!teacher && <div className="metric-toolbar">
        <span className="spoiler-badge">探究中隐藏终值 · 防剧透</span>
        <button className="verify-link" type="button" onClick={onVerify}>核对精确值 <ArrowRight size={12}/></button>
      </div>}

      {dsl.kind === 'integral_region' && integral && <>
        <div className="surface-mode-row" role="group" aria-label="重积分演示模式">
          <button type="button" className={demoMode === 'ray' ? 'selected' : ''} aria-pressed={demoMode === 'ray'} onClick={() => onDemoMode('ray')}>先一后二 · 扫掠</button>
          <button type="button" className={demoMode === 'slice' ? 'selected' : ''} aria-pressed={demoMode === 'slice'} onClick={() => onDemoMode('slice')}>先二后一 · 切片</button>
        </div>
        <div className="surface-toggle-row">
          <button type="button" className={showProjection ? 'selected' : ''} aria-pressed={showProjection} onClick={onShowProjection}>投影 <MathText>{`D_{${integral.planeLabel}}`}</MathText></button>
          <button type="button" onClick={() => onGridMode(nextGrid())}>{gridLabel}</button>
          {dsl.domain.coord !== 'polar' && demoMode === 'ray' && (
            <button type="button" className={sweepSwapped ? 'selected' : ''} aria-pressed={sweepSwapped} onClick={onToggleSweepSwapped}>
              {`换序对比 · 按${dsl.domain.coord === 'cartesian_y' ? 'x' : 'y'}扫`}
            </button>
          )}
        </div>
        {(() => {
          const isDirectedRay = integral.mode === 'ray' && rayPoint !== null
          const swapped = integral.mode === 'ray' && sweepSwapped ? integral.swappedSweep : undefined
          const sweep = integral.mode === 'ray' && !isDirectedRay && !swapped ? integral.sweep : undefined
          let statusLeft = `垂直 ${integral.axis} 轴切片`
          let statusRight = integral.mode === 'slice' ? `${integral.axis}₀ = ${integral.slice.w0.toFixed(3)}` : ''
          let outputText = integral.mode === 'slice' ? `${integral.axis}₀=${integral.slice.w0.toFixed(2)}` : safeParam.toFixed(2)
          if (isDirectedRay && integral.mode === 'ray') {
            statusLeft = `定点穿线 (${integral.axis} 方向)`
            statusRight = `(${integral.ray.x.toFixed(2)}, ${integral.ray.y.toFixed(2)})`
            outputText = `(${integral.ray.x.toFixed(1)},${integral.ray.y.toFixed(1)})`
          } else if (swapped) {
            statusLeft = `换序扫掠 (${swapped.varSymbol} 方向)`
            statusRight = swapped.intervals.length > 1 ? `分裂为 ${swapped.intervals.length} 段` : `${swapped.intervals.length} 段交区间`
            outputText = `${swapped.varSymbol}₀=${swapped.wValue.toFixed(2)}`
          } else if (sweep) {
            if (sweep.kind === 'polar') {
              statusLeft = '极角扫掠 θ'
              statusRight = `${Math.round(sweep.uValue * 180 / Math.PI)}°`
              outputText = `θ=${formatPiCompact(sweep.uValue)}`
            } else {
              statusLeft = `外层扫掠 ${sweep.varSymbol}₀`
              statusRight = `${sweep.innerSymbol}∈[${sweep.vLow.toFixed(2)},${sweep.vHigh.toFixed(2)}]`
              outputText = `${sweep.varSymbol}₀=${sweep.uValue.toFixed(2)}`
            }
          }
          return <>
            <div className="parameter-status">
              <span>{statusLeft}</span>
              <span>{statusRight}</span>
            </div>
            <div className="slider-row">
              <label htmlFor="surface-parameter" className="sr-only">{dsl.parameter.label ?? '扫掠变量'}</label>
              <input id="surface-parameter" className="glow-slider" type="range" min={min} max={max} step="0.005" value={safeParam} style={{ '--progress': `${progress}%` } as CSSProperties} onChange={e => onParam(Number(e.target.value))}/>
              <output htmlFor="surface-parameter" className="parameter-value">{outputText}</output>
            </div>
            {swapped && swapped.intervals.length > 1 && (
              <div className="surface-split-badge" role="status">
                分段提醒：{swapped.varSymbol}₀ = {swapped.wValue.toFixed(2)} 处横截分裂为 {swapped.intervals.length} 段
              </div>
            )}
            {integral.mode === 'slice' && dsl.criticalLevels?.length ? (
              <div className="surface-critical-chips" role="group" aria-label="临界截面快捷跳转">
                {dsl.criticalLevels.map(level => (
                  <button key={level.label} type="button" className={Math.abs(integral.slice.w0 - level.value) < 0.025 ? 'selected' : ''} onClick={() => onJumpSliceZ(level.value, integral.heightBounds)}>
                    <MathProse text={level.label}/>
                  </button>
                ))}
              </div>
            ) : null}
            <div className="dock-measurements" aria-label="实时互动读数">
              {isDirectedRay && integral.mode === 'ray' ? <>
                <MetricRow label={`穿入 ${integral.axis}₁`} value={integral.ray.zLow} digits={4}/>
                <MetricRow label={`穿出 ${integral.axis}₂`} value={integral.ray.zHigh} digits={4}/>
                <MetricRow label={`截线段长 Δ${integral.axis}`} value={integral.ray.thickness} digits={4}/>
              </> : swapped ? <>
                <TextRow label={`外层位置 ${swapped.varSymbol}₀`} value={swapped.wValue.toFixed(3)}/>
                {swapped.intervals.length === 0
                  ? <TextRow label="当前截段" value="空（0 段）"/>
                  : swapped.intervals.slice(0, 3).map((iv, idx) => (
                    <TextRow key={idx} label={swapped.intervals.length > 1 ? `第 ${idx + 1} 段 ${swapped.innerSymbol}` : `${swapped.innerSymbol} 区间`} value={`[${iv.uStart.toFixed(2)}, ${iv.uEnd.toFixed(2)}]`}/>
                  ))}
              </> : sweep ? (
                sweep.kind === 'polar' ? <>
                  <TextRow label="极角 θ" value={`${formatPiCompact(sweep.uValue)} (${Math.round(sweep.uValue * 180 / Math.PI)}°)`}/>
                  <TextRow label="极径区间 r" value={`[${sweep.vLow.toFixed(2)}, ${sweep.vHigh.toFixed(2)}]`}/>
                  <MetricRow label="射线长度 Δr" value={sweep.stripLength} digits={3}/>
                  {sweep.stripLength > 1e-4 && <MetricRow label={`中点高度 Δ${integral.axis}`} value={sweep.midColumn.thickness} digits={3}/>}
                </> : <>
                  <TextRow label={`内层区间 ${sweep.innerSymbol}`} value={`[${sweep.vLow.toFixed(2)}, ${sweep.vHigh.toFixed(2)}]`}/>
                  <MetricRow label={`截面面积 A(${sweep.varSymbol}₀)`} value={sweep.curtainArea} digits={4}/>
                  <MetricRow label={`中点高度 Δ${integral.axis}`} value={sweep.midColumn.thickness} digits={4}/>
                </>
              ) : integral.mode === 'slice' ? <>
                <MetricRow label={`切片位置 ${integral.axis}₀`} value={integral.slice.w0} digits={4}/>
                <MetricRow label={`当前截面面积 A(${integral.axis}₀)`} value={integral.slice.area} digits={4}/>
              </> : null}
            </div>
          </>
        })()}
        {teacher && <>
          <div className="dock-measurements" aria-label="确定性高斯求积验算">
            <MetricRow label="投影面积 S(D)" value={integral.domainArea} digits={6}/>
            <MetricRow label="区域体积 V" value={integral.volume} digits={6}/>
            {(dsl.integralKind !== 'volume' || dsl.integrandExpr) && <MetricRow label="重积分值 I" value={integral.integralValue} digits={6}/>}
          </div>
          <div className="verification-formula"><MathLabel text={dsl.formula}/></div>
        </>}
        {teacher || revealBounds ? (
          <div className="metric-details">
            <div className="metric-origin-note"><MathLabel text={dsl.domainLabel}/></div>
            <div className="metric-origin-note"><MathLabel text={dsl.zBoundsLabel}/></div>
            {!teacher && <button type="button" className="surface-spoiler-toggle" onClick={onToggleRevealBounds}>收起参考定限</button>}
          </div>
        ) : (
          <button type="button" className="surface-spoiler-toggle" onClick={onToggleRevealBounds}>防剧透：参考定限已隐藏 · 点击核对</button>
        )}
      </>}

      {dsl.kind === 'revolution_solid' && solid && <>
        <div className="surface-mode-row" role="group" aria-label="旋转体截面模式">
          <button type="button" className={sectionMode === 'horizontal' ? 'selected' : ''} aria-pressed={sectionMode === 'horizontal'} onClick={() => onSectionMode('horizontal')}>水平截面</button>
          <button type="button" className={sectionMode === 'tilted' ? 'selected' : ''} aria-pressed={sectionMode === 'tilted'} onClick={() => onSectionMode('tilted')}>斜截曲线</button>
          <button type="button" className={sectionMode === 'axial' ? 'selected' : ''} aria-pressed={sectionMode === 'axial'} onClick={() => onSectionMode('axial')}>轴截面</button>
        </div>
        <div className="surface-toggle-row">
          <button type="button" className={showSpheres ? 'selected' : ''} aria-pressed={showSpheres} onClick={onShowSpheres}>内切 / 外接球</button>
          <button type="button" onClick={() => onGridMode(nextGrid())}>{gridLabel}</button>
        </div>
        <div className="parameter-status">
          <span>{sectionMode === 'axial' ? '沿轴剖开看轴截面' : <>当前截面：<b>{solid.section.shape}</b></>}</span>
          <span>{sectionMode === 'axial' ? `剖角 ${Math.round(progress * 1.8)}°` : `${solid.axis}₀ = ${solid.section.z0.toFixed(3)}`}</span>
        </div>
        <div className="slider-row">
          <label htmlFor="surface-parameter" className="sr-only">{sectionMode === 'axial' ? '沿轴剖开比例' : (dsl.parameter.label ?? '截面位置')}</label>
          <input id="surface-parameter" className="glow-slider" type="range" min={min} max={max} step="0.005" value={safeParam} style={{ '--progress': `${progress}%` } as CSSProperties} onChange={e => onParam(Number(e.target.value))}/>
          <output htmlFor="surface-parameter" className="parameter-value">{sectionMode === 'axial' ? `${Math.round(progress)}%` : `${solid.axis}₀=${solid.section.z0.toFixed(2)}`}</output>
        </div>
        {sectionMode === 'tilted' && <>
          <div className="parameter-status surface-substatus">
            <span>斜截平面倾角</span>
            <span>{effectiveTilt.toFixed(0)}°</span>
          </div>
          <div className="slider-row">
            <label htmlFor="surface-tilt" className="sr-only">斜截倾角</label>
            <input id="surface-tilt" className="glow-slider" type="range" min={0} max={85} step="1" value={effectiveTilt} style={{ '--progress': `${(effectiveTilt / 85) * 100}%` } as CSSProperties} onChange={e => onTiltDeg(Number(e.target.value))}/>
            <output htmlFor="surface-tilt" className="parameter-value">{effectiveTilt.toFixed(0)}°</output>
          </div>
          {dsl.shape === 'cone' && (() => {
            const parabolaDeg = Math.atan2(dsl.height, dsl.baseRadius) * 180 / Math.PI
            return <div className="surface-critical-chips" role="group" aria-label="圆锥曲线临界倾角">
              <button type="button" className={Math.abs(effectiveTilt - 25) < 1 ? 'selected' : ''} onClick={() => onTiltDeg(25)}>椭圆 25°</button>
              <button type="button" className={Math.abs(effectiveTilt - parabolaDeg) < 1 ? 'selected' : ''} onClick={() => onTiltDeg(Number(parabolaDeg.toFixed(2)))}>抛物线 {parabolaDeg.toFixed(1)}°</button>
              <button type="button" className={Math.abs(effectiveTilt - 70) < 1 ? 'selected' : ''} onClick={() => onTiltDeg(70)}>双曲线 70°</button>
            </div>
          })()}
        </>}
        <div className="dock-measurements" aria-label="截面实时读数">
          {solid.section.radius !== null && <MetricRow label="截面半径" value={solid.section.radius} digits={4}/>}
          <MetricRow label="截面面积" value={solid.section.area} digits={4}/>
        </div>
        {teacher && <>
          <div className="dock-measurements" aria-label="旋转体确定性解析度量">
            {solid.slantHeight !== null && <MetricRow label="母线长 l" value={solid.slantHeight} digits={6}/>}
            <MetricRow label="侧面积" value={solid.lateralArea} digits={6}/>
            <MetricRow label="表面积" value={solid.totalArea} digits={6}/>
            <MetricRow label="体积 V" value={solid.volume} digits={6}/>
            <MetricRow label="内切球 r" value={solid.inscribedSphere.radius} digits={6}/>
            <MetricRow label="外接球 R" value={solid.circumscribedSphere.radius} digits={6}/>
            {solid.sectorAngleDeg !== null && <MetricRow label="展开扇形角" value={solid.sectorAngleDeg} unit="°" digits={3}/>}
          </div>
          <div className="verification-formula"><MathLabel text={dsl.formula}/></div>
        </>}
      </>}

      {dsl.kind === 'general_revolution' && generalRev && <>
        <div className="surface-mode-row" role="group" aria-label="一般旋转体微元模式">
          <button type="button" className={sectionMode !== 'axial' ? 'selected' : ''} aria-pressed={sectionMode !== 'axial'} onClick={() => onSectionMode('disk')}>圆盘 / 垫圈切片</button>
          <button type="button" className={sectionMode === 'axial' ? 'selected' : ''} aria-pressed={sectionMode === 'axial'} onClick={() => onSectionMode('axial')}>旋转母线轴截面</button>
        </div>
        <div className="surface-toggle-row">
          <button type="button" onClick={() => onGridMode(nextGrid())}>{gridLabel}</button>
        </div>
        <div className="parameter-status">
          <span>{sectionMode === 'axial' ? `沿 ${generalRev.axis} 轴剖开看母线` : `旋转轴：${generalRev.axis} 轴`}</span>
          <span>{sectionMode === 'axial' ? `剖角 ${Math.round(progress * 1.8)}°` : `${generalRev.axis}₀ = ${generalRev.section.u0.toFixed(3)}`}</span>
        </div>
        <div className="slider-row">
          <label htmlFor="surface-parameter" className="sr-only">{sectionMode === 'axial' ? '沿轴剖开比例' : (dsl.parameter.label ?? '微元位置')}</label>
          <input id="surface-parameter" className="glow-slider" type="range" min={min} max={max} step="0.005" value={safeParam} style={{ '--progress': `${progress}%` } as CSSProperties} onChange={e => onParam(Number(e.target.value))}/>
          <output htmlFor="surface-parameter" className="parameter-value">{sectionMode === 'axial' ? `${Math.round(progress)}%` : `${generalRev.axis}₀=${generalRev.section.u0.toFixed(2)}`}</output>
        </div>
        <div className="dock-measurements" aria-label="旋转切片实时读数">
          <MetricRow label="外半径 R" value={generalRev.section.outerRadius} digits={4}/>
          {dsl.innerRadiusExpr && <MetricRow label="内半径 r" value={generalRev.section.innerRadius} digits={4}/>}
          <MetricRow label={sectionMode === 'axial' ? '轴半截面面积' : '圆盘截面积 A'} value={generalRev.section.area} digits={4}/>
        </div>
        {teacher && <>
          <div className="dock-measurements" aria-label="一般旋转体确定性高斯求积">
            <MetricRow label="体积 V" value={generalRev.volume} digits={6}/>
            <MetricRow label="外侧面积 S侧" value={generalRev.lateralArea} digits={6}/>
            {generalRev.innerLateralArea > 0 && <MetricRow label="内侧面积 S内" value={generalRev.innerLateralArea} digits={6}/>}
          </div>
          <div className="verification-formula"><MathLabel text={dsl.formula}/></div>
        </>}
        <div className="metric-details">
          <div className="metric-origin-note"><MathLabel text={dsl.profileLabel}/></div>
        </div>
      </>}
    </>}
  </section>
}
