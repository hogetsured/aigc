# 立几智境

面向高中数学立体几何教学的 Web 互动工作台，将确定性三维几何求解引擎、AI 题干三维重构、多模态识图、苏格拉底式学生辅导与课堂分步演示整合在同一全屏 3D 舞台中。

## 核心能力

- **AI 题干建模与多模态识图**：支持直接输入/粘贴题干（自动规范化 Markdown / LaTeX / Word 文本并检测公式粘贴缺损），或通过粘贴/拖拽/上传题图调用 `/api/extract-problem` 转录题干；后端 `/api/parse-problem` 编译为声明式 `SceneDSL`，并在前端与服务端执行拓扑、尺寸、闭合性与目标合法性校验。
- **六大经典母题库**：在「经典母题库」按截面（正方体动点截面、垂直体对角线 $AC_1$ 截面）、翻折（菱形沿 $BD$ 翻折、直角三角形沿斜边高翻折）、外接球（正四棱锥动态外接球、墙角型三棱锥补形）三组收录六大母题，内置临界参数药丸、实时度量与三步导播剧本。
- **通用高考多面体与复合构型（`custom_polyhedron`）**：支持常规凸棱柱（含斜棱柱）、棱锥、四面体的二面角（含钝二面角有向计算）、平面夹角、线面角、点面距、垂直检验、外接球（`circumsphere`）、确定性多面体截面以及线段动点与极值追踪；支持多小问条件拆解（默认先载入第 1 问构型）与独立构型切换。
- **空间解析曲面与重积分双引擎（`surface_integral`）**：通过 `shared/surfaceRouting.ts` 实现跨引擎自动路由，面向空间二次曲面、旋转体、球面、柱面及重积分问题提供极坐标雅可比（Jacobian）精确积分与自适应三维曲面渲染。
- **确定性几何与精确数式呈现**：所有空间坐标、截面求交、Rodrigues 翻折旋转、球心线性方程组与空间度量均由纯数学引擎以 IEEE-754 双精度求解，绝不由大模型替代算术结论；`exactMath` 识别常见整数、分数与二次根式，结合 KaTeX 在面板与验算单中规范排版，并内置 `answerCheck` / `normalCheck` 答案与法向量校对。
- **流式编译反馈与学生/教师双模式**：
  - **极简流式编译与新手导览**：题干编译支持 NDJSON 流式思考状态提示（`CompileThinkingRow`）与编译校验锁定；配备液态玻璃新手引导（`OnboardingTour`）。
  - **学生端（AI 解题辅导）**：基于当前引擎全精度快照进行审题、辅助构造、向量论证三阶引导，回复经指令校验后通过 `DirectorDirective` 联动相机、点面高亮、辅助线与坐标系开关；开启「✏️ 试连辅助线」可在 3D 模型上亲手连接顶点/中点/截面交点，实时判断同表面/同截面构造资格并触发静默纠偏。
  - **教师端（课堂分步演示）**：提供 PPT 风格三步课堂演示卡片、常驻板书与易错点支架、一键控图指令，以及独立法向量开关与原始叉积验算单。
- **冰雾液态玻璃与多端舞台**：全屏原生 Three.js 场景配合 WebGL2 离屏 SDF 液态玻璃折射合成（并带 CSS 回退），支持同舞台 3D 封面、本地题目历史抽屉（最近 20 条）与 900px 以下手机竖屏自适应布局。

## 在线体验

- **公网访问地址**：`http://120.27.213.61:3001/`

## 目录结构

```text
src/
  App.tsx                     # 应用主入口、双入口切换与全局状态协调
  index.css                   # 全局 @theme 色板、自托管字体、KaTeX 与玻璃样式
  components/                 # CoverStage、Viewport3D、ControlIslands、ModelingPanel、DirectorPanel、
                              # CompileThinkingRow、OnboardingTour、HistoryDrawer 等
  data/                       # presets.ts（六大经典母题）、modeling.ts、guide.ts
  engine/                     # geometryEngine.ts、exactMath.ts、mathNotation.ts、sceneDsl.ts、customPolyhedron.ts、
                              # surfaceRenderer.ts、answerCheck.ts、normalCheck.ts、foldingModel.ts、pedagogyPlan.ts、
                              # studentConstruction.ts、validateDirective.ts、liquidGlassPass.ts 等
  hooks/                      # useDirectorController.ts（导播状态机、参数动画与取消控制）
  services/                   # guideApi.ts、imagePrepare.ts、problemHistory.ts、coverSession.ts
shared/                       # 前后端共用协议、题干规范化、本地规则编译与解析曲面数学（socratic.ts、
                              # problemCompiler.ts、surfaceMath.ts、surfaceCompiler.ts、surfaceRouting.ts 等）
server/                       # Express 5 统一服务（app.ts、service.ts、prompt.ts、compilerPrompt.ts、visionPrompt.ts、
                              # surfacePrompt.ts、surfaceGuidePrompt.ts、audit.ts 等）
tests/                        # Node 内置单元测试（几何引擎、精确数式、DSL、通用多面体、解析曲面与服务端）
scripts/                      # smoke-api.mjs 等接口冒烟脚本
deploy/                       # 生产部署脚本
```

## 技术栈

- **前端**：React 19、TypeScript、Vite 8、Tailwind CSS v4（`@tailwindcss/vite`）、`lucide-react`、`katex`
- **3D 与图形**：原生 `three`（`OrbitControls`、`CSS2DRenderer`）与自定义 WebGL2 离屏折射合成（不使用 `@react-three/fiber`）
- **字体**：自托管 HarmonyOS Sans、Noto Serif SC、Tinos（兜底 Times New Roman）
- **服务端**：Node.js 24、Express 5、`tsx`、OpenAI 兼容 Chat Completions 接口

## 本地开发与校验

需要 **Node.js 24**。将 `.env.example` 复制为 `.env` 并配置服务端模型密钥（密钥仅在服务端加载，禁止暴露给前端）：

```sh
npm install
npm run dev:all
```

常用校验与生产启动命令：

```sh
npm test            # 运行本地单元测试（使用本地假上游，不消耗真实 API）
npm run lint        # oxlint 静态检查
npm run build       # 前后端及 shared TypeScript 编译检查 + Vite 构建 dist/
npm run test:api    # 在后端已运行时执行接口冒烟测试
```

生产模式（同端口 `3001` 托管 `dist/` 与 `/api`）：

```sh
npm run build
npm start           # Linux / macOS
npm run start:windows  # Windows PowerShell
```

## 文档导航

| 文档 | 内容说明 |
| --- | --- |
| [ENGINE.md](./ENGINE.md) | 确定性几何引擎、坐标映射、精确数式识别与 3D 导播控制器 |
| [PRESETS.md](./PRESETS.md) | 六大经典母题定义、临界值、三步剧本与本地规则匹配 |
| [SCENE_DSL.md](./SCENE_DSL.md) | `SceneDSL` 声明式协议、多小问拆解与学生试连判定 |
| [CUSTOM_POLYHEDRON.md](./CUSTOM_POLYHEDRON.md) | 通用凸多面体拓扑校验、五类空间度量与外接球求解 |
| [SERVER.md](./SERVER.md) | 统一后端 API、思考编译/超长重试、心跳保活与脱敏审计 |
| [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) | 界面视觉、WebGL2 液态玻璃配方、排印与交互规范 |
| [AGENTS.md](./AGENTS.md) | 工程开发与提交前检查约束 |
