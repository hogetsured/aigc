import { getPreset } from './presets.ts'
import type { PresetId } from './presets.ts'

export const MODELING_NOTICE = 'Step 3-B 已接入 SceneDSL 题干编译；本模块保留六大母题的旧版离线路由供兼容。'
export const MODELING_EXAMPLES = [
  { label: '正方体截面', text: '棱长为2的正方体，M、N分别为AB、AD中点，P在C1A1上运动，t=0.25，求平面MNP的截面。' },
  { label: '菱形翻折', text: '边长为2、∠BAD=60°的菱形ABCD沿BD翻折，二面角θ=90°，求AC长度。' },
  { label: '球心穿越底面', text: '正四棱锥的底面是边长2的正方形，高h=1，探究外接球球心是否在底面下方。' },
] as const
export type ModelingResult = { ok: true; presetId: PresetId; value: number; description: string } | { ok: false; reason: string }

/** Limited, deterministic keyword router. It never claims to solve arbitrary new statements. */
export function parseLocalProblem(input: string): ModelingResult {
  const text = input.trim().replaceAll('₁', '1').replaceAll('θ', 'theta').replaceAll('Θ', 'theta').replace(/[ＡＢＣＤＰＭＮＯ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replaceAll('＝', '=').replaceAll('根号2', '√2')
  if (!text) return { ok: false, reason: '请先输入题干，或点选一个示例。' }
  let id: PresetId | undefined
  if (/菱形/.test(text) && /翻折|折叠|二面角/.test(text)) id = 'rhombus-fold'
  else if (/直角三角形/.test(text) && /斜边.*高|高.*翻折|AH/.test(text)) id = 'altitude-fold'
  else if (/正四棱锥|正方形.*棱锥|棱锥.*正方形/.test(text)) id = 'pyramid-sphere'
  else if (/墙角|两两垂直/.test(text) && /三棱锥|PA|侧棱/.test(text)) id = 'corner-sphere'
  else if (/正方体/.test(text) && /垂直|法向量/.test(text) && /体对角线|AC1/.test(text)) id = 'cube-normal'
  else if (/正方体/.test(text) && /AB/.test(text) && /AD/.test(text) && /中点/.test(text) && /C1A1/.test(text)) id = 'cube-mnp'
  if (!id) return { ok: false, reason: '未匹配到已支持的六个母题。请明确几何体、折痕或动点路径；当前场景保持不变。' }
  const size = text.match(/(?:棱长|边长)\s*(?:为|等于|取|=)?\s*(-?[0-9.]+)/)
  if (size && Number(size[1]) !== 2 && id !== 'altitude-fold') return { ok: false, reason: '该母题当前只支持题库中边长为 2 的定义，请调整题干或使用示例。' }
  if (id === 'altitude-fold' && /等腰/.test(text)) return { ok: false, reason: '斜边高模型当前采用 AB=3、AC=4、BC=5，不匹配等腰直角三角形。' }
  const fixedLengths:Record<string,number> = id==='altitude-fold'?{AB:3,AC:4,BC:5}:id==='corner-sphere'?{PA:2,PB:2}:id==='rhombus-fold'?{AB:2,BC:2,CD:2,DA:2,BD:2}:id.startsWith('cube')?{AB:2,AD:2}:{}
  for(const [name,length]of Object.entries(fixedLengths)){
    const specified=text.match(new RegExp(`${name}\\s*(?:=|为|等于)\\s*(-?[0-9]+(?:\\.[0-9]+)?)`,'i'))
    if(specified&&Number(specified[1])!==length)return {ok:false,reason:`当前母题要求 ${name}=${length}，题干长度不匹配。`}
  }
  if (id === 'rhombus-fold') {
    const angle = text.match(/BAD\s*(?:=|为|等于)\s*(\d+(?:\.\d+)?)/)
    if (angle && Number(angle[1]) !== 60) return { ok: false, reason: '菱形预设要求 ∠BAD=60°，当前题干的角度不匹配。' }
  }
  const preset = getPreset(id)
  const pattern = preset.parameter.symbol === 't' ? /(?:\bt\b)\s*(?:=|为|等于|取)\s*(-?√2|-?[0-9]+(?:\.[0-9]+)?(?:\/[0-9]+)?)/i
    : preset.parameter.symbol === 'θ' ? /(?:theta|二面角)\s*(?:=|为|等于|取)?\s*(-?[0-9]+(?:\.[0-9]+)?(?:\/[0-9]+)?)/i
    : /(?:\bh\b|高度|棱锥高|高|PC)\s*(?:=|为|等于|取)?\s*(-?√2|-?[0-9]+(?:\.[0-9]+)?(?:\/[0-9]+)?)/i
  const match = text.match(pattern)
  const raw = match?.[1]
  if(match&&/^\s*(?:[+*/^×÷.]|[eE][+-]?\d)/.test(text.slice((match.index??0)+match[0].length)))return {ok:false,reason:'暂不支持参数中的复合表达式，请先写成数值；未改动场景。'}
  const explicit = preset.parameter.symbol==='t'?/\bt\s*(?:=|为|等于|取)/i:preset.parameter.symbol==='θ'?/theta\s*(?:=|为|等于|取)/i:/(?:\bh|PC)\s*(?:=|为|等于|取)/i
  const symbolicHeight = preset.parameter.symbol==='h'&&/PC\s*=\s*h\b/i.test(text)&&!/\bh\s*(?:=|为|等于|取)/i.test(text)
  if(!raw&&explicit.test(text)&&!symbolicHeight)return {ok:false,reason:'参数格式暂不支持。可输入十进制、简单分数或高度 √2；未改动场景。'}
  const value = raw?.includes('√2') ? (raw.startsWith('-')?-Math.SQRT2:Math.SQRT2) : raw?.includes('/') ? Number(raw.split('/')[0]) / Number(raw.split('/')[1]) : raw ? Number(raw) : preset.parameter.default
  if (!Number.isFinite(value) || value < preset.parameter.min || value > preset.parameter.max) return { ok: false, reason: `${preset.parameter.symbol} 必须在 [${preset.parameter.min}, ${preset.parameter.max}] 内，未改动场景。` }
  return { ok: true, presetId: id, value, description: `已匹配母题 ${preset.number} · ${preset.shortTitle}，${preset.parameter.symbol}=${Number(value.toFixed(4))}${preset.parameter.unit}。` }
}
