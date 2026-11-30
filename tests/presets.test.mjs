import test from 'node:test'
import assert from 'node:assert/strict'
import katex from 'katex'
import { PRESETS, buildPresetScene, getPreset, presetsForTab } from '../src/data/presets.ts'
import { parseLocalProblem, MODELING_EXAMPLES } from '../src/data/modeling.ts'
import { advanceGuide } from '../src/data/guide.ts'
import { validateDirective } from '../src/engine/validateDirective.ts'
import { distance, dot, sub, vec } from '../src/engine/geometryEngine.ts'
import { createSceneFacts } from '../shared/socratic.ts'
const near=(a,b,tol=1e-8)=>assert.ok(Math.abs(a-b)<tol,`${a} != ${b}`)
const point=(a,b)=>near(distance(a,b),0)

test('six presets are reachable, finite over their domains, with three distinct complete director steps',()=>{
  assert.equal(PRESETS.length,6)
  for(const tab of [0,1,2]) assert.equal(presetsForTab(tab).length,2)
  for(const preset of PRESETS){
    assert.equal(new Set(preset.steps.map(step=>step.explanation)).size,3)
    assert.ok(preset.pedagogyPlan.axisStrategy && preset.pedagogyPlan.commonPitfalls.length)
    for(let i=0;i<=30;i++){
      const t=preset.parameter.min+(preset.parameter.max-preset.parameter.min)*i/30
      const model=buildPresetScene(preset.id,t)
      assert.ok(Object.values(model.points).every(p=>[p.x,p.y,p.z].every(Number.isFinite)))
      assert.ok(model.measurements.every(metric=>Number.isFinite(metric.value)))
      if(model.sphere) for(const p of Object.values(model.polyhedron.vertices)) near(distance(p,model.sphere.center),model.sphere.radius)
    }
    for(const [i,step] of preset.steps.entries()){
      assert.equal(step.level,i+1)
      const model=buildPresetScene(preset.id,step.directive.setParamValue)
      assert.doesNotThrow(()=>validateDirective({id:i,...step.directive},model))
      assert.ok(step.directive.cameraPreset||step.directive.cameraPosition)
      assert.equal(typeof step.directive.toggleAxes,'boolean')
      assert.ok(step.directive.drawAuxLines.length>0)
      assert.doesNotThrow(()=>katex.renderToString(step.formula,{throwOnError:true}))
    }
  }
})
test('the classroom steps and guide targets use the same deterministic parameter positions', () => {
  for (const preset of PRESETS) {
    const current = buildPresetScene(preset.id, preset.parameter.default)
    const facts = createSceneFacts(current, false, 1)
    assert.deepEqual(facts.surfaceFaces, current.polyhedron.faces)
    assert.deepEqual(facts.mathematicalCoordinates[current.originName.replaceAll('₁', '1')], vec())
    for (const [index, step] of preset.steps.entries()) {
      const action = facts.availableActions[index]
      const target = buildPresetScene(preset.id, step.directive.setParamValue)
      assert.equal(action.level, step.level)
      assert.equal(action.directives.toggleAxes, step.directive.toggleAxes)
      assert.equal(action.directives.setParamValue, target.value)
      assert.deepEqual(action.targetFacts.measurements, target.measurements)
    }
  }
})
test('default section gives five exact critical shapes and isosceles trapezoid',()=>{
  for(const [t,shape]of [[0,'五边形'],[.25,'正六边形'],[.5,'等腰梯形'],[.75,'矩形'],[1,'三角形']])assert.equal(buildPresetScene('cube-mnp',t).status,shape)
  const m=buildPresetScene('cube-mnp',.25);point(m.points.M,vec(2,1,0));point(m.points.N,vec(1,0,0));point(m.points.P,vec(.5,1.5,2));near(m.section.area,3*Math.sqrt(3))
})
test('normal-to-diagonal section has the specified triangles and central regular hexagon',()=>{
  for(const [t,names]of [[1/3,['B','D','A1']],[2/3,['B1','D1','C']]]){
    const m=buildPresetScene('cube-normal',t)
    assert.equal(m.section.shape,'正三角形');near(m.section.area,2*Math.sqrt(3))
    for(const name of names)assert.ok(m.section.vertices.some(v=>distance(v.point,m.points[name])<1e-8))
  }
  assert.equal(buildPresetScene('cube-normal',.5).section.shape,'正六边形')
  near(buildPresetScene('cube-normal',.5).section.area,3*Math.sqrt(3))
  for(const t of [.1,.2,.4,.6,.8,.9])near(buildPresetScene('cube-normal',t).section.area,buildPresetScene('cube-normal',1-t).section.area)
})
test('rhombus rotations obey supplied coordinates, constant sides, 60° angle, and AC formula',()=>{
  for(const angle of [15,60,90,120,180]){
    const m=buildPresetScene('rhombus-fold',angle),r=angle*Math.PI/180,{A,B,C,D}=m.points
    point(A,vec(0,Math.sqrt(3)*Math.cos(r),Math.sqrt(3)*Math.sin(r)))
    for(const [u,v]of [[A,B],[A,D],[B,C],[C,D]])near(distance(u,v),2)
    near(dot(sub(B,A),sub(D,A))/4,.5)
    near(distance(A,C),2*Math.sqrt(3)*Math.sin(r/2));near(m.folding.dihedralDegrees,angle)
  }
})
test('3-4-5 altitude folding distinguishes dihedral, line-plane angle, and volume',()=>{
  for(const angle of [15,30,90,150,180]){
    const m=buildPresetScene('altitude-fold',angle),{A,B,C,H}=m.points,r=angle*Math.PI/180
    near(distance(A,B),3);near(distance(A,C),4);near(distance(A,H),12/5);near(distance(B,H),9/5)
    near(m.measurements[1].value,288/125*Math.sin(r));near(m.measurements[0].value,Math.asin(.6*Math.sin(r))*180/Math.PI)
  }
  near(distance(buildPresetScene('altitude-fold',180).points.B,vec(16/5,0,0)),5)
})
test('pyramid sphere crosses base at sqrt(2), including the degenerate characteristic triangle',()=>{
  for(const h of [.8,1,Math.SQRT2,2,3.5]){
    const m=buildPresetScene('pyramid-sphere',h),sphere=m.sphere
    near(sphere.center.z,(h*h-2)/(2*h));near(sphere.radius,(h*h+2)/(2*h));point(sphere.baseCenter,vec())
    near(dot(sub(sphere.center,sphere.baseCenter),sub(m.points.A,sphere.baseCenter)),0)
  }
  assert.ok(buildPresetScene('pyramid-sphere',1).points.O.z<0)
  assert.equal(buildPresetScene('pyramid-sphere',Math.SQRT2).status,'O 与 O₁ 重合')
  point(buildPresetScene('pyramid-sphere',Math.SQRT2).points.O,vec())
})
test('wall-corner tetrahedron has a dynamic rectangular completion and diameter PT',()=>{
  for(const h of [1,1.7,2,3,3.5]){
    const m=buildPresetScene('corner-sphere',h),s=m.sphere
    point(s.center,vec(1,1,h/2));near(s.radius,Math.sqrt(8+h*h)/2)
    near(distance(m.points.P,m.points.T),2*s.radius);point(m.points.T,vec(2,2,h))
    assert.equal(s.completionBox.edges.length,12)
    for(const p of Object.values(s.completionBox.vertices))near(distance(p,s.center),s.radius)
    assert.equal(getPreset('corner-sphere').steps[1].directive.showCompletionBox,true)
  }
})
test('guide progresses 1 -> 2 -> 3, vector fills missing construction, and reset works',()=>{
  let s={level:1,followups:0}
  let next=advanceGuide(s,'next');assert.deepEqual(next.appendLevels,[2]);s=next.state
  next=advanceGuide(s,'next');assert.deepEqual(next.appendLevels,[3]);s=next.state
  next=advanceGuide(s,'next');assert.equal(next.state.level,3);assert.equal(next.state.followups,1)
  assert.deepEqual(advanceGuide({level:1,followups:0},'vector').appendLevels,[2,3])
  assert.equal(advanceGuide(s,'reset').state.level,1)
})
test('local modeling matches all six supported families and preserves requested parameters',()=>{
  for(const example of MODELING_EXAMPLES)assert.equal(parseLocalProblem(example.text).ok,true)
  for(const [text,id,value]of [
    ['棱长2的正方体M、N为AB、AD中点，P在C1A1上运动，t=0.75','cube-mnp',.75],
    ['正方体过P作垂直于体对角线AC1的截面，t=1/3','cube-normal',1/3],
    ['菱形沿BD翻折，二面角θ=120','rhombus-fold',120],
    ['直角三角形沿斜边高AH翻折，二面角θ=30','altitude-fold',30],
    ['正四棱锥底面边长2，高h=√2，探究外接球','pyramid-sphere',Math.SQRT2],
    ['墙角型三棱锥PA PB PC两两垂直，PC=3','corner-sphere',3],
    ['墙角型三棱锥PA、PB、PC两两垂直，PA=PB=2，PC=h','corner-sphere',2],
  ]){const result=parseLocalProblem(text);assert.equal(result.ok,true,text);assert.equal(result.presetId,id);near(result.value,value)}
  for(const text of ['', '任意圆锥求切球', '正四棱锥，高h=20', '正四棱锥，高h=-1', '正四棱锥，高h=π','正四棱锥，高h=1+2', '棱长 为 3 的正方体过P作垂直于AC1的截面','等腰直角三角形沿斜边高翻折','直角三角形沿斜边高AH翻折，AB=5，AC=12','墙角三棱锥两两垂直，PA=3'])assert.equal(parseLocalProblem(text).ok,false,text)
})
