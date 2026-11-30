# 确定性几何引擎与 3D 导播

产品主流程按来源分别使用 `src/data/presets.ts` 中的 `buildPresetScene`（六大经典母题）与 `src/engine/sceneDsl.ts` / `src/engine/customPolyhedron.ts`（AI 题干重构模型）。`src/engine/scenes.ts` 中的 `createSceneModel` 仅保留用于底层回归校验，不是当前产品主入口。

## 坐标映射与数值精度

- 所有公开输入、引擎求解结果与导播相机坐标均采用右手系数学坐标 `{ x, y, z }`，**z 轴竖直向上**。
- Three.js 渲染坐标通过行列式为 `+1` 的正交变换 `mathToScene` 映射为 `[y - center.y, z - center.z, x - center.x]`。`center` 仅用于场景居中，数学建系原点另由 `SceneModel.origin`（及 `originName`）指定。
- 核心计算全部采用 IEEE-754 双精度浮点与尺度相关容差（如截面距离容差取包围盒对角线的 `1e-9`），不做中间舍入，仅在展示时格式化。这里的“确定性精确求解”指严格几何解析算法，而非任意精度符号代数。

## 核心数学模块（`src/engine/geometryEngine.ts`）

`geometryEngine.ts` 保持纯数学计算，不依赖 React、Three.js 或 DOM：

1. **凸多面体截面 `solvePolyhedronSection(polyhedron, planeDefinition)`**
   - 支持三点式（固定点或 `{ kind: 'lerp', u, v, t }` 动点）与法向过点式平面。
   - 遍历全部棱求有符号距离交点；保留共面棱端点、合并重合交点与来源棱，并在平面局部正交基内按极角排序、剔除共线冗余点，使用平移后空间鞋带公式计算面积。
   - 形状判定覆盖空截面、点、线段、三角形、正三角形、梯形、等腰梯形、矩形、四边形、五边形、六边形、正六边形等（正多边形同时校验等边与等角，不以顶点数替代）。
2. **绕棱翻折 `solveFoldingScene(input)`**
   - 使用 Rodrigues 公式 `rotateAroundLine` 绕任意有向折痕旋转点群，保持轴向投影、到轴距离及点群内部距离不变。
   - 同时基于垂直折痕平面上的投影计算实际二面角 `dihedralDegrees` 与平面角弧线采样；配合 `src/engine/foldingModel.ts` 支持距离约束反求折叠角、折后动点以及平面角 arm 命名隔离。
3. **动态外接球与补形 `solveSphereScene(input)` & `buildCircumsphereVisual(...)`**
   - 从不共面顶点构建三元线性方程组并主元消元求解球心与半径，校验全部顶点共球残差；共面或不共球点集显式报错。
   - 当输入三棱锥确实存在三条两两垂直棱时，自动生成长方体补形 `completionBox` 与体对角线直径，一般构型返回 `null`。
   - 通用多面体外接球由 `buildCircumsphereVisual` 选取体积最大的四点解算球心并逐点核对共球容差 `max(1e-4, R × 1e-3)`。
4. **通用凸多面体度量 `solveCustomPolyhedron(polyhedron, targets)`**
   - 统一处理 `dihedral`（按公共棱与 `sidePoints` 保留半平面方向与钝角余弦；无公共棱时计算两平面锐/直角夹角）、`line_plane_angle`、`point_plane_dist`、`perpendicular`（线线/线面/面面残差）与 `circumsphere`。
5. **同表面/同截面试连判定 `checkSurfaceConnection(polyhedron, first, second, section?)`**
   - 在 `studentConstruction.ts` 与纯引擎间共享，以归一化点面距离和凸多边形内测判断两点是否同属某一外表面或当前有界截面（相邻共面面合并判定）。
6. **空间解析曲面与重积分双引擎（`shared/surfaceMath.ts`、`shared/surfaceRouting.ts`、`src/engine/surfaceRenderer.ts`）与校对模块**
   - `surfaceRouting.ts` 依据题干解析构型特征在多面体引擎（`custom_polyhedron`）与解析曲面/重积分引擎（`surface_integral`）之间执行自动跨引擎路由；`surfaceMath.ts` 结合极坐标雅可比（Jacobian）变换精确求积，并由 `surfaceRenderer.ts` 完成三维曲面网格与区域边界采样渲染。
   - `src/engine/answerCheck.ts` 与 `src/engine/normalCheck.ts` 分别负责答案（含角度口径）与法向量手算结果校对。

## 精确数式与公式排版

- `src/engine/exactMath.ts`：识别常见整数、分数及 $\frac{p\sqrt{d}}{q}$ 形式（支持根号下 `2, 3, 5, 6, 7, 10, 11, 13, 14, 15, 17, 19, 21, 22, 26, 29, 30` 等常见高考无理数），输出 `formatExactNumberLatex` 与 `formatExactCoordinateLatex`，未命中时保留近似小数与悬停全精度 tooltip。
- `src/engine/mathNotation.ts`：为题干、对话气泡、板书与参数读数提供安全 KaTeX 排版（禁用 HTML/trust），自动识别点线面名称、下标、坐标、分数与根式。

## 3D 空间导播（`DirectorDirective`）

指令接口位于 `src/engine/scenes.ts`，运行前经 `src/engine/validateDirective.ts` 校验，由 `src/hooks/useDirectorController.ts` 统一调度：

```ts
send({
  cameraPreset: 'demo',            // 也支持 cameraPosition / cameraTarget（数学坐标）
  highlightPoints: ['M', 'N', 'P'],
  drawAuxLines: [{ from: 'C1', to: 'A1', label: 'P 的运动路径' }],
  highlightPlanes: ['plane1', 'plane2'],     // 通用模式目标面
  highlightFaces: ['ABCD'],                  // 外表面顶点集合匹配
  highlightCustomPlanes: [['A', 'C', 'C1']], // 3–8 个共面已知点围成的自定义平面
  setParamValue: 0.25,
  toggleAxes: true,
  toggleNormals: true,
  showCompletionBox: false,
  clearOverlays: false,
  durationMs: 1100,
})
```

- 省略高亮或辅助线数组保留当前叠加层，传 `[]` 清空对应项，`clearOverlays: true` 一并清除 AI 点面高亮、辅助线与补形框（不影响学生自连线与坐标系开关）。
- 参数动画每帧经数学引擎重新求解，保证滑块、几何体、标签坐标与空间度量共用同一状态；手动拖拽或切换题目会立即中断未完成的过渡。

## 验证

`npm test` 基于 Node 24 原生 TypeScript 支持运行 12 个测试文件（共 264 项用例：`tests/answerCheck.test.mjs`、`customPolyhedron.test.mjs`、`exactMath.test.mjs`、`geometryEngine.test.mjs`、`mathNotation.test.mjs`、`normalCheck.test.mjs`、`presets.test.mjs`、`quickProblemImport.test.mjs`、`sceneDsl.test.mjs`、`server.test.mjs`、`surfaceEngine.test.mjs`、`visualPolish.test.mjs`）。修改引擎或协议后需依次执行 `npm test` 与 `npm run build`。
