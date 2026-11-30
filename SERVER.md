# 统一后端与实时 AI 服务

需要 **Node.js 24**。运行 `npm install`，将 `.env.example` 复制为 `.env` 并仅在本地配置模型密钥；**严禁**将密钥写入 `src/`、`server/` 源码或任何 `VITE_` 变量。

## 环境变量说明（`.env.example`）

- `PORT`（默认 `3001`）、`HOST`（开发默认 `127.0.0.1`，生产默认 `0.0.0.0`）
- `LLM_BASE_URL`（如 `https://api.deepseek.com`）、`LLM_API_KEY`、`LLM_MODEL`
- `LLM_COMPILE_MODEL`（可选，单独指定题干编译模型，缺省沿用 `LLM_MODEL`）
- `LLM_COMPILE_THINKING`（`enabled` | `disabled` | `auto`，默认 `enabled`；仅题干编译向官方 `api.deepseek.com` 请求开启思考，辅导对话与识图仍禁用思考以控制延迟）
- `LLM_COMPILE_REASONING_EFFORT`（可选，向兼容 OpenAI 网关透传 `reasoning_effort`）
- `VISION_MODEL`（可选，多模态识图模型覆写，缺省沿用 `LLM_MODEL`）
- `AI_RATE_LIMIT_PER_MIN`（每 IP 每分钟轻接口 AI 导播限流，默认 `30`，设 `0` 关闭）
- `AI_HEAVY_RATE_LIMIT_PER_MIN`（每 IP 每分钟重接口建模/识图限流，默认 `10`，设 `0` 关闭）
- `AI_MAX_CONCURRENT_COMPILES`（全局同时执行中的 AI 编译上限，命中缓存不占名额，默认 `8`，设 `0` 关闭）
- `AI_DAILY_BUDGET`（每日上游 AI 调用总次数上限，按 `Asia/Shanghai` 自然日归零，命中缓存不扣预算，默认 `1500`，设 `0` 不限）
- `ACCESS_CODE`（可选访问口令；留空表示免登录开放，设值后所有 AI 接口需通过 `POST /api/auth` 获取 `HttpOnly` 签名 Cookie）
- `ACCESS_COOKIE_SECRET`（可选 Cookie 签名密钥，缺省由 `ACCESS_CODE` 派生）
- `COMPILE_CACHE_FILE`（可选编译缓存落盘路径，默认 `server/compile_cache.local.json`）
- `AUDIT_LOG_FILE`（可选审计日志路径，默认 `server/aigc_audit_log.jsonl`）
- `TRUST_PROXY`（默认 `false`；仅在部署于 Nginx/Caddy 等可信反向代理之后时设为 `true`/`1`，避免直接暴露公网端口时 `X-Forwarded-For` 被伪造绕过限流）
- `ALLOWED_ORIGIN`（可选，逗号分隔的额外 CORS 允许来源；同源与本机回环地址默认放行）

## 启动与验证

```sh
npm run dev:all
```

同时启动 Vite 开发服务器（默认 `http://localhost:5173`，端口占用时顺延）与 `tsx watch` 后端（默认 `http://localhost:3001`，Vite 将 `/api` 代理至后端）。

```sh
npm run build      # 前后端及 shared TypeScript 编译检查 + 构建 dist/
npm test           # 运行 12 组本地单元测试（264 项用例，使用假上游，不消耗真实额度）
npm run test:api   # 后端已运行时执行冒烟调用与降级检查（可通过 API_ORIGIN 指定地址）
npm run lint       # oxlint 静态检查
```

## 接口清单（`server/app.ts` & `server/service.ts`）

1. **`GET /api/health` 与 `POST /api/auth`**
   - `GET /api/health` 对外仅返回 `{ status, mode }`（`unverified` | `live` | `fallback`）；仅当配置了 `ACCESS_CODE` 时附带 `{ authRequired: true, authenticated }`，绝不泄露网关主机、模型名、密钥状态或内部时间戳。
   - 启用 `ACCESS_CODE` 时，客户端通过 `POST /api/auth` 提交 `{ code }` 校验，通过后下发 HMAC-SHA256 签名的 `HttpOnly; SameSite=Lax` Cookie。
   - 使用 15 秒缓存的认证 `GET /models` 探测发现断连；首次真实生成成功前保持 `unverified`，生成成功后切换为 `live`。
2. **`POST /api/extract-problem`**（多模态识图）
   - 接收 `{ imageDataUrl, hint? }`（JSON 请求上限 `8mb`，校验 5 MB 以内的 PNG / JPEG / WebP 魔数与 Base64 完整性）。
   - 超时 **45 秒**、`max_tokens: 2048`、`temperature: 0.1`；返回规范化后的 `statement`、`diagramNotes` 与 `warnings`。
3. **`POST /api/parse-problem`**（题干编译为 `SceneDSL`）
   - 接收 `{ statement, diagramNotes? }`，结合 `shared/surfaceRouting.ts` 自动分流至专用动态家族、常规凸多面体（`custom_polyhedron`）或空间解析曲面/重积分引擎（`surface_integral`，对应 `server/surfacePrompt.ts`），并校验坐标、闭合拓扑、目标半平面及多小问 `pedagogyPlan`。
   - **思考编译、NDJSON 流式进度与超长重试**：支持向前端输出 NDJSON 流式思考与编译进度事件；深度思考编译（`deepCompile`）超时 **180 秒**、`max_tokens: 24576`（普通编译 **55 秒**、`4096`），最多支持 2 次校验修复重试（若 `finish_reason === "length"` 且启用了 `reasoning_effort: "high"`，自动降级为 `"medium"` 并提示精简推导）；请求期间服务端保持心跳防止代理或浏览器超时断连。
   - 上游失败或不可用时回退到 `compileLocalProblem` 确定性本地规则（超时无法本地建模时返回明确的超时重试提示）。
4. **`POST /api/socratic-guide`**（学生辅导与教师控图）
   - 接收 `question`、`history`、`intent`（`question` | `next` | `vector` | `construction` | `stage`）、`sceneState` 与可选 `subQuestionIndex`，由 `shared/socratic.ts` 校验，解析曲面场景自动路由至 `server/surfaceGuidePrompt.ts`。
   - 服务端按母题或已校验 DSL 重算几何事实，屏蔽伪造事实与 `system` 历史消息；单次生成上限 `4096` tokens、超时 **45 秒**，支持 1 次 JSON/指令校验修复。失败时返回 HTTP 200 与 `mode: "fallback"` 的本地启发。

## 兼容重试与脱敏审计

- 首次请求附带 `response_format: { type: "json_object" }`；`parseModelJson` 内置 `repairJsonSyntax` 自动修复未转义 LaTeX 反斜杠、字符串内裸换行及尾随逗号等常见模型 JSON 语法瑕疵。若上游返回 400/422 明确不支持格式或思考参数，自动移除对应参数重试；遇 502/503/504 时等待 600ms 后重试一次。
- 每次真实调用（及编译缓存命中）均串行追加写入 JSONL 文件 `server/aigc_audit_log.jsonl`（可通过 `AUDIT_LOG_FILE` 覆盖），记录工具名、模型、时间戳、`requestId`、尝试序号、耗时 `durationMs`、HTTP 状态码、结果、`cacheHit`、`escalated`、`representative`、`validationErrorKind` 与结构化脱敏摘要（仅包含母题 ID、层级、参数、点名、字数与图像元信息，**绝不记录**原始题干、对话正文或密钥）；写入失败时通过 `auditRecorded: false` 显式提示。可用 `npm run audit:summary`（加 `--include-legacy` 合并历史 `server/aigc_audit_log.json`）一键导出成功率、缓存命中率、P50/P90 时延与失败原因分布表。

## 生产运行

- Linux / macOS：`npm run build` 后执行 `npm start`。
- Windows PowerShell：`npm run build` 后执行 `npm run start:windows`。

两者均以 `NODE_ENV=production` 在 `3001` 端口同源托管 `dist/` 静态资源、`/api` 接口与 SPA 路由（Express 5 `/{*path}`，拒绝点文件与未知 `/api`，绝不暴露根目录 `.env` 或审计日志）。
