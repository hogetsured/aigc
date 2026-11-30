# SceneDSL 题干编译与学生试连

「AI 题干建模」是工作台主入口之一，支持输入或导入高中立体几何文字题干（自动规范化 Markdown / LaTeX / Word 粘贴文本）以及通过图片粘贴、拖拽、文件选择调用多模态识图（`POST /api/extract-problem`）提取题干后再编译。所有几何数值与空间度量均由本地数学引擎计算，模型只输出声明式结构。

## 题干三维重构（`/api/parse-problem`）

- 请求：`POST /api/parse-problem`，携带 `{ "statement": "题干", "diagramNotes"?: "配图备注" }`（`statement` 最长 4000 字，`diagramNotes` 最长 1000 字）。
- 成功返回 `{ ok: true, sceneDsl, mode: "live" | "fallback", model, requestId, auditRecorded }`；不支持或冲突题干返回 `{ ok: false, message, mode, model, requestId, auditRecorded }`；非法请求返回 HTTP 400。
- 内置快捷示例（`shared/problemCompiler.ts` 的 `RECONSTRUCTION_EXAMPLES` 与 `ONLINE_EXAM_EXAMPLE`）涵盖：长方体截面、矩形沿对角线翻折、墙角外接球、直角梯形四棱锥二面角、菱形四棱锥动点最值、四棱锥点面距与高考多问真题。
- 若上游不可用或关闭，自动回退到 `compileLocalProblem` 的确定性本地规则；无法明确解析的题干不会编造虚假模型，而是保留当前沙盒并提示原因。

### `SceneDSL` 声明式协议（`src/engine/sceneDsl.ts`）

仅声明几何拓扑与参数关系，严禁代码求值、表达式注入或由模型提供最终测量答案：

```json
{
  "version": 1,
  "title": "长方体截面",
  "statement": "长3、宽2、高2，M、N为AB、AD中点，P在C1A1上运动。",
  "geometry": { "type": "box", "width": 3, "depth": 2, "height": 2 },
  "parameter": { "min": 0, "max": 1, "initial": 0.25 },
  "fixedPoints": [
    { "name": "M", "kind": "lerp", "from": "A", "to": "B", "t": 0.5 },
    { "name": "N", "kind": "lerp", "from": "A", "to": "D", "t": 0.5 }
  ],
  "movingPoint": { "name": "P", "kind": "lerp", "from": "C1", "to": "A1" },
  "mode": { "kind": "section", "plane": { "kind": "points", "points": ["M", "N", "P"] } },
  "exploration": [
    { "title": "审题识图", "question": "哪些点固定，哪个点运动？" },
    { "title": "辅助构造", "question": "怎样找到截面在底面上的交线？" },
    { "title": "论证建系", "question": "怎样用平面方程验证截面？" }
  ]
}
```

### 支持的几何家族

1. **专用动态家族**：
   - `box` 配 `section`：支持三点式（固定点或动点）以及非零法向量过点模式；当截面法向量为参数 $t$ 的仿射函数时，校验会解析检查其模长最小值，防止仅采样端点遗漏中间退化。
   - `rhombus { side, angleDegrees }`、`rectangle { width, depth }` 配 `folding { hinge: ["B", "D"], movingPoints: ["A"], foldedVertex?, foldDistance?, angleTarget?, perpendicular? }`：翻折二面角 15°～180°（180° 展平）；已知折后距离约束时由 `foldingModel.ts` 反求二面角，若另有线段动点则滑块控制线段比例。
   - `rightTetrahedron { a, b }`、`squarePyramid { side }` 配 `sphere`：参数为竖直高度 $h$（0.3～6）。
   - 专用家族尺寸范围 0.25～6，固定比例点最多 8 个并按依赖顺序定义。
2. **通用凸多面体（`custom_polyhedron`）**：
   - 覆盖常规凸棱柱（含斜棱柱）、棱锥、四面体的二面角、平面夹角、线面角、点面距、垂直检验与外接球（`circumsphere`），并支持单个线段动点与极值追踪。详细协议见 [CUSTOM_POLYHEDRON.md](./CUSTOM_POLYHEDRON.md)。

### 多小问拆解与独立构型（`pedagogyPlan`）

- `src/engine/pedagogyPlan.ts` 支持将包含 `(1) / (2)` 等多问的题干拆解为 `sharedStem`、`subQuestions` 与 `subQuestionScopes`。
- 当不同小问携带互斥或独立的几何条件（`independentGeometry`）时，系统标出当前已建模小问（`modeled`），允许教师和学生在拆解条中切换不同小问或按当前小问单独重构模型，并在切回时恢复所属父题干上下文（`restoreParentProblem`）。

## 亲手试连与 AI 纠偏

1. 点击相机栏上方的 **「✏️ 试连辅助线」** 开启试连模式（再次点击或点「清除自连线」管理自连线）。
2. 通过原生 Raycaster 短点两个可选发光点完成连接（仅主指针左键、轨迹位移 `< 5px` 且时长 `≤ 500ms` 有效；拖拽旋转与多指手势不误选，按 `Esc` 取消首点）。
3. 可选点包含多面体顶点、`K...`（棱中点）与 `I...`（当前截面与棱的瞬时交点，展示时按人性化点名格式化）；重合位置只展示一个可选点，参数拖动后消失的交点自动隐藏对应自连线。
4. **同表面/同截面判定**：`checkSurfaceConnection`（`src/engine/studentConstruction.ts` 与 `geometryEngine.ts` 前后端共享）判定两点是否共处于同一**有界外表面或当前有界截面**（相邻共面面合并判定）：
   - 满足条件：绘制翠绿实线（`#059669`）。
   - 未满足共同表面/截面条件：绘制琥珀虚线，并静默向 `POST /api/socratic-guide` 发送 `intent: "construction"` 与 `behaviorEvent: { type: "aux-line-attempt", from, to, result }`。服务端忽略客户端 `result` 并确定性重算后交由导师 Prompt 纠偏（不改变学生参数；明确区分“两点数学上总共面”与“当前题设表面/截面内的构造资格”）。
5. 自连线最多保留 30 条，重复连接同一对点会替换旧线；清除自连线不影响 AI 导播生成的辅助线。等待回复期间若切换题目或拖动参数，旧请求会被取消且过期指令不会自动覆盖新场景。
