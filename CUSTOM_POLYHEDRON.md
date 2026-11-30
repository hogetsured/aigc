# 通用高考多面体（`custom_polyhedron`）

除专用截面、翻折与外接球动态家族外，「AI 题干建模」对常规凸棱柱（含斜棱柱）、棱锥、四面体统一编译为 `custom_polyhedron`，支持五类空间度量以及单个线段动点的实时极值追踪；曲面、非闭合或退化构型会被友好拒绝。系统会校验闭合拓扑、可识别的题设长度/垂直/平行关系，但不能将几何合法性校验视为任意自然语言条件的形式化证明。

## 核心能力与典型场景

在本地开发启动 `npm run dev:all` 后，可直接在「AI 题干建模」选择内置示例（如 **梯形四棱锥二面角**、**菱形四棱锥动点最值**、**四棱锥点面距** 或 **2022 新高考Ⅰ卷 · 直三棱柱**）点击「建立 3D 场景」体验：

- **直角梯形四棱锥二面角**：例如 `AB∥CD，AD⊥AB，AB=4，CD=2，AD=2，PA⊥平面ABCD，PA=3`，求二面角 `B-PC-D` 的余弦值。引擎直接高亮 `BPC` 与 `PCD` 双平面及加粗公共棱 `PC`，计算得钝二面角余弦 $-\sqrt{17/26} \approx -0.808608$（绝不用锐夹角偷换），教师模式可展开 `n₁`、`n₂` 原始叉积法向量与相对建系原点的顶点坐标。
- **缺尺寸/缺投影题干**：如简略题干未给定边长或垂足投影，会在 `representative: true` 与 `assumptions` 中显式标注代表性构型说明，面板与 AI 均明确提示当前度量仅属于该代表性构型。
- **线段动点与极值**：支持声明单个 `movingPoint`（`lerp`）及最多 8 个比例辅助点 `fixedPoints`（可依赖动点）；对 `line_plane_angle` 最值题，引擎解析求得解析临界值与端点候选并在滑块下方生成极值药丸。当 `dihedral` 公共棱 `hinge` 固定时，三点目标半平面支持包含一个动点或依赖辅助点（校验全区间内三点不共线），拖参时同步重绘目标面填充、轮廓、面名与法向量。
- **通用外接球（`circumsphere`）**：可指定至少 4 个固定不共面 `sphereVertices`（缺省取凸壳全部顶点），选取体积最大四点解算球心并逐点核对共球容差 `max(1e-4, R × 1e-3)`；已有题设点 `O` 时保留原点名并用 `O_sphere`（展示为 $O'$）标注球心。

## SceneDSL 扩展协议（`src/engine/customPolyhedron.ts`）

```json
{
  "version": 1,
  "title": "梯形四棱锥二面角",
  "statement": "原题干",
  "geometry": {
    "type": "custom_polyhedron",
    "vertices": { "A": [0, 0, 0], "B": [4, 0, 0], "C": [2, 2, 0], "D": [0, 2, 0], "P": [0, 0, 3] },
    "edges": [["A", "B"], ["B", "C"], ["C", "D"], ["D", "A"], ["P", "A"], ["P", "B"], ["P", "C"], ["P", "D"]],
    "faces": [["A", "B", "C", "D"], ["P", "A", "B"], ["P", "B", "C"], ["P", "C", "D"], ["P", "D", "A"]],
    "originVertex": "A",
    "highlightTargets": {
      "taskType": "dihedral",
      "plane1": { "label": "面BPC", "points": ["B", "P", "C"] },
      "plane2": { "label": "面PCD", "points": ["P", "C", "D"] },
      "hinge": ["P", "C"],
      "sidePoints": ["B", "D"]
    },
    "representative": false,
    "assumptions": []
  },
  "mode": { "kind": "custom_polyhedron" },
  "parameter": { "min": 0, "max": 1, "initial": 0 },
  "fixedPoints": [],
  "exploration": [
    { "title": "审题识图", "question": "二面角的棱与两侧半平面分别是什么？" },
    { "title": "辅助构造", "question": "怎样把问题转化为垂直 PC 的两条射线夹角？" },
    {
      "title": "建系验证",
      "question": "哪些向量点积应为零？如何校验法向量？",
      "directive": { "cameraPreset": "iso", "highlightPlanes": ["plane1", "plane2"], "toggleAxes": true, "toggleNormals": true }
    }
  ]
}
```

### 约束与求解边界

- **拓扑限制**：支持 4～40 个顶点及辅助点（辅助中点/垂足可直接放进 `vertices`，不改变外表面边界）、最多 100 条棱（`edges` 可省略并由 `faces` 自动推导）、4～64 个外表面（每面 3～16 点），坐标绝对值 `≤ 1000`。校验器自动完成共面面极角排序、统一外向绕序、每棱两面闭合、Euler 公式 $V - E + F = 2$ 与非零体积检查。
- **五类 `highlightTargets.taskType`**：
  - `dihedral`：`plane1`、`plane2`，以及显式 `hinge` / `sidePoints`（共享两点时自动推断公共棱与侧点；若两面无公共棱且未指定 `hinge`，则回退为“平面夹角 $\cos\varphi / \varphi$”，按法向量计算锐角或直角）。
  - `line_plane_angle`：`plane1` 与 `line`。
  - `point_plane_dist`：`plane1` 与 `point`。
  - `perpendicular`：`line + line2`（线线）、`line + plane1`（线面）或 `plane1 + plane2`（面面）。数值残差仅作当前构型核验，不冒充一般性定理证明。
  - `circumsphere`：可选 `sphereVertices`（至少 4 个固定不共面顶点）。
- **教学与导播联动**：`DirectorDirective` 支持 `highlightPlanes`、`highlightFaces`、`highlightCustomPlanes`、`toggleNormals`、`clearOverlays` 等；当题干包含多个条件互异的小问时，配合 `pedagogyPlan.subQuestionScopes` 在同一题目内支持切换不同小问或触发针对性重构。

## 验证

`npm test` 中的 `tests/customPolyhedron.test.mjs`、`tests/exactMath.test.mjs` 与 `tests/sceneDsl.test.mjs` 覆盖钝二面角、平面夹角、绕序/刚体变换不变性、线面角极值、点面距、三类垂直判定、通用外接球、斜三棱柱/四面体、退化拓扑、错误题设、代表性标记及导播协议校验。修改后需执行 `npm test` 与 `npm run build`。
