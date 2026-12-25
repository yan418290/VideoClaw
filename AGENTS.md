# VideoClaw ???????? Trae?

# VideoClaw 项目记忆

## 横切模块维护约定（必须全项目同步）

项目的四个横切能力不是单页功能。任何新增或修改 AI 生成相关功能时，必须逐项检查下列模块，缺一不可。

### 1. 费用追踪（Cost Tracking）

- 生成入口必须用 `backend/core/cost_tracker.py` 的 `cost_scope(name)` 包裹实际 AI 调用，结束时读取 `scope.summary()` 持久化。
- 已接入链路：
  - 流水线：`pipelines/runner.py`
  - 沙箱：`api/routers/sandbox.py` 每个工具接口
  - 自由创作：`core/orchestrator.py::execute_stage`，按阶段合并进 `session.cost.by_stage`
  - Vibe知识大赏：`pipelines/vibe_workflow.py` 每步 `cost_scope("vibe:<step>")`，`_chat` 内 `record_llm` 记录文本用量
  - TTS：`pipelines/tts.py` 已完整接入费用追踪与前端预估
- 定价唯一来源：`backend/models/config_model.py` 的 `MODEL_CONFIG["models"]`，字段为 `price_per_1k_input_token`、`price_per_1k_output_token`、`price_per_image`、`price_per_second`；币种已是人民币（CNY），不做汇率换算。
- 生成前预估：前端统一用 `frontend/lib/cost.ts`（`fetchModelPricing` / `estimateLlmCost` / `estimateImageCost` / `estimateVideoCost` / `formatCny`）。已覆盖：
  - `components/pipelines/PipelinePage.tsx`：standard / action_transfer / digital_human / short_drama
  - `components/pipelines/TalkExplainerPage.tsx`、`ProductPromoPage.tsx`：按 `agents.*.text.model` 预估文本模型费用
  - `components/pipelines/VibeStudio.tsx`：整片预估（文本 5 步 + 配图张数 + 旗舰档图生视频秒数，口径对齐 `vibe_workflow._build_plan`）
  - `components/pipelines/ImageTextStudio.tsx`：大纲（文本）+ 逐页出图两段预估
  - `components/WorkflowPanel.tsx` 与六个 Stage 组件：逐阶段预估
  - `components/Sandbox/Sandbox.tsx`：沙箱生成面板
- 生成前看不到数字即为缺陷：新增生成入口必须同时接入上述预估，不能只显示生成后的「花费」。
- 生成后展示：流水线 `task.cost`、自由创作 `session.cost`、沙箱历史 `record.cost`，统一在 `frontend/components/HistoryPage.tsx` 渲染「花费」。
- 运行时护栏：`record_llm` / `record_image` / `record_video` 在无 `cost_scope` 时会输出 warning（每个 kind+model 仅一次）。日志出现该告警即说明新功能漏包 `cost_scope`。

### 2. 我的资产（Assets）

- 后端 `backend/assets_store.py` 自动扫描三类来源：
  - session artifacts：`_collect_session_sources`
  - pipeline tasks：`_collect_task_sources`（`pipelines.storage.list_tasks`）
  - sandbox history：`_collect_sandbox_sources`
- 通过递归 `_walk_media` 提取媒体文件，新增 artifact 形态可自动覆盖。
- 新增功能只要把产物写入上述三类来源（session artifact / task artifact / sandbox history files），资产页自动出现，无需改代码。
- 只有新增「全新的任务存储体系」时，才需要新增 `_collect_*` 并在 `list_project_sources` 中聚合。

### 3. 历史任务（History）

- 前端 `frontend/components/HistoryPage.tsx` 聚合：
  - 流水线任务（`fetchPipelineTasks`）
  - 沙箱进行中任务（`fetchSandboxTasks`）+ 沙箱已完成历史（`fetchSandboxHistory`，含实际花费）
  - 自由创作会话（`fetchSessions`）
- 新增任务类型时必须同步：
  1. 后端提供列表与取消接口
  2. `frontend/lib/workflowApi.ts` 增加响应类型与 fetch 函数（含 `cost` 字段）
  3. HistoryPage 增加映射函数，并对齐 `PROJECT_META`、`PROJECT_KEYS`、状态筛选
- 固定项目键：`standard`、`action_transfer`、`digital_human`、`short_drama`、`free_create`、`sandbox`。
- 已新增能力：历史任务「用同参数重跑」、「批量导出产物」、「未完成项目继续」入口，后端对应 `/api/project/{id}/rerun`、`/api/project/{id}/export`、`/api/project/{id}/continue` 端点。

### 4. API 配置（Settings）

- 前端 `frontend/app/settings/page.tsx` 通过 `/api/config` GET/PUT；后端 `backend/api/routers/configuration.py`。
- 新增模型能力或厂商时必须同步：
  - `GROUPS[].fields`（`models.llm` / `vlm` / `image_it2i` / `image_t2i` / `video_first_frame` / `video_start_end` / `video_reference`）
  - `VIDEO_SLOTS`、`CATEGORY_PROVIDERS`、`CATEGORY_META`、`MODEL_PLACEHOLDERS`
  - `ONEKEY_VENDORS`、`ONEKEY_PRESETS`、`PROVIDER_LABELS`
  - 后端 `config_model.MODEL_CONFIG["models"]` 的模型定义与定价字段
- 费用预估与配置页展示依赖同一份 `MODEL_CONFIG`，改价只需改后端配置。
- 设置页版面约定（`frontend/app/settings/page.tsx`，用户明确要求，勿回退）：
  - 区块顺序：全局 API 配置 → 全局 API 配置（免费版）→ 图文创作 API 配置 → 单独配置API → 语音合成 TTS。
  - 五个区块**一律默认折叠**：`globalSectionOpen` / `freeSectionOpen` / `imageTextOpen` / `advancedOpen` / `ttsOpen` 初始均为 `false`，表头用 `ChevronRight/ChevronDown` + 右侧「展开/收起」；折叠时表头仍需显示关键状态（启用与否、运行状态徽标）。
  - 层级字号统一：`h1`=`text-2xl font-semibold text-gray-900`；区块 `h2`=`text-base font-semibold text-gray-900`；区块内卡片 `h3`=`text-sm font-semibold text-gray-800`；卡片内分组 `h4`=`text-xs font-semibold text-gray-700`；区块说明文字=`text-xs text-gray-500`；辅助状态文字=`text-[11px] text-gray-400`。区块容器统一 `rounded-2xl border border-gray-200 bg-white p-5 shadow-sm`。
  - 折叠标题按钮内不可嵌套 `<button>`（右侧徽标/刷新按钮要放在 button 外），且用 `<span className="block">` 代替 `<p>`。
  - 全局 API 配置**默认启用**：`backend/config.py` 的 `DEFAULT_CONFIG["global_api"].enabled = True`。启用但密钥为空时 `Config.get_global_route()` 返回 `None`，自动回落到智能体自身配置，因此默认开启是安全的。
- 配置页预设与后端模型注册表必须严格对齐 `backend/config_model.py` 的 `MODEL_CONFIG["models"]`，新增模型时需同步更新前端预设并添加构建期校验，防止用户选择无效模型导致主流程报错。

## 图文创作（image_text）大纲页数治理

- 自 RedInk 移植时**没有**带走页数保障，RedInk 本身也是软提示，全盘复制修不好这类问题。
- `backend/agents/image_text/prompts/outline_prompt.txt` 的占位符固定为 `{topic}` `{platform}` `{page_count}` `{page_divider_count}`，`OutlineService._build_prompt()` 必须四个都传，缺一个就 `KeyError`；模板里的示例是 6 页，务必保留「示例页数与输出无关」的声明，否则模型会锚定到 6 页。
- 页数链路：`OutlineService.generate_outline()` → 不符则最多 `MAX_OUTLINE_ATTEMPTS=3` 次带「纠正指令」重试 → 仍不符用 `_fit_page_count()` 按 `封面 + 中间内容 + 总结` 裁切（**只减不增**，不足不编造），并回传 `requested_page_count` / `page_count` / `count_warning`，前端 `ImageTextStudio` 显示黄色提示。
- index 只有一个空间：`_parse_outline` 必须用 `len(pages)` 连续编号（不能用 `enumerate(pages_raw)` 原始下标，跳空段会断裂）；`image_service.generate_images_stream` 与前端都用位置下标，前端 `setPages` 处再统一 `map((p,i)=>({...p,index:i}))` 兜底。
- 温度读取不能用 `block.get("temperature") or 1.0`（会让用户配的 0 失效）。`config_bridge.build_text_config()` 未配置时返回 `None`，由 `outline_service` 落到 `DEFAULT_OUTLINE_TEMPERATURE=0.7`。
- `generate_outline(style_id=...)` 已接入 `DEFAULT_STYLE_PROMPTS`，会把风格名/描述注入提示词的「视觉风格」段，勿再当成死参数。

## 全项目开发检查清单（新增/修改 AI 功能时）

1. 生成调用包 `cost_scope` 并持久化 summary；前端生成前显示预计费用，生成后显示实际花费。
2. 产物写入 session artifact / task artifact / sandbox history，确保资产页自动收录。
3. 任务可查询、可取消，并接入 HistoryPage 与 workflowApi 类型。
4. 模型能力同步 API 配置的 `GROUPS` / `VIDEO_SLOTS` / `ONEKEY_PRESETS` / `CATEGORY_PROVIDERS` 与 `config_model` 定价。
5. 前端新增后端路由前缀时，必须在 `frontend/next.config.ts` 的 `rewrites()` 里补 `source/destination`（`/api/xxx` 与 `/api/xxx/:path*` 两条）；漏配时浏览器侧全部 404，页面表现为「状态永远不对、按钮点了没反应」，极易误判成后端 bug。`/api/cost` 路由已补全，费用预估全线正常。
6. 验证命令：
   - 后端：`& ".\.venv\Scripts\python.exe" -m compileall -q core models api pipelines`；新增核心功能需补充对应单元测试，当前已覆盖队列取消、存储并发、路径校验、重启恢复四类场景。
   - 前端：`npx tsc --noEmit -p tsconfig.json`；巨型组件需按职责拆分，避免单文件超过 1500 行。
7. 两个服务都**不会热更新**：后端 `api_server.py` 用 `uvicorn.run(app)` 无 reload；前端跑 `next start -p 3101` 生产构建。改完代码必须 `npm run build` 并重启进程才生效。

## 豆包免费版（逆向豆包 API + 去水印）

融合 `doubao2api`（逆向服务）与 `doubao-downloader`（去水印取源），作为零成本可选全局后端。

- 后端根：`backend/doubao_free/`
  - `vendor/doubao2api/`：移植的 FastAPI 服务；`browser_client.py` 在**解析上游响应处**替换无水印直链（图片 `image.image_ori_raw.url`，视频丢弃 `download_url` 改用 `vid/node_id` 走 aispace 三步换 `main_url`）。禁止用正则改写 `tplv-*-watermark` 签名 URL。
  - `watermark.py`：纯函数融合层（URL 挑选、payload 构造、`annotate()` 写 `watermark_removed/source/note/requested`）。
  - `server.py`：强制 `DOUBAO_HOST=127.0.0.1`、`DOUBAO_PORT=9190`、`DOUBAO_ALLOW_UNPROTECTED_BIND=false`、`DOUBAO_STRIP_WATERMARK(_VIDEO)=true`。
  - `manager.py`：子进程托管（start/stop/probe/status/request）+ 同步 `ensure_running/ensure_available` 供生成链路阻塞式拉起。
- 配置：`config.py` 的 `doubao_free`（服务本体）与 `free_api`（接管范围）两段，独立于 `global_api`。
  - 优先级 **free > 付费 global > agent 自定义**；`FREE_API_EXEMPT_AGENTS = {"image_text"}`，图文创作流水线永不接管（用户明确要求）。
  - `Config.get_free_route()` 同时给出 `strip_image_watermark` / `strip_video_watermark` 与按 category 生效的 `strip_watermark`。
- 路由：`provider == "doubao_free"` 在 `llm_client.py` / `image_client.py` / `video_client.py` 三处分支，客户端在 `models/{llm,image,video}_doubao_free.py` + 共用 `models/doubao_free_common.py`。
  - **必须 `proxy=""` 且 `requests.Session.trust_env=False`**，否则回落厂商代理会使 127.0.0.1 请求失败。
  - 服务端 `/v1/images/generations` 不支持参考图 → 图生图走 `/v1/images/edits`；参考图统一转 data URI（绕开服务端 SSRF 与本地路径限制）。
  - `/v1/video/generations` 同步阻塞（服务端内部轮询），超时建议 ≥300s。
- API：`api/routers/doubao_free.py` 暴露 11 个 `/api/doubao-free/*` 端点。`manager.is_allowed_path()` 白名单**绝不透传** `/auth/eval`、`/admin`、`/v1/files/download`。
- 定价：`config_model.MODEL_CONFIG` 登记 8 个 `doubao_*` 免费模型，全部 provider `doubao_free`、价格 0、`price_text: 免费版 ¥0`。费用链路复用 `image_client`/`video_client` 末尾的统一 `record_image/record_video`，无需改客户端。
- 前端：`frontend/lib/doubaoFreeApi.ts` + `app/settings/page.tsx` 的 `renderFreeSection()`（区块「全局 API 配置（免费版）」，**位于付费「全局 API 配置」之下**）。两个全局区块与「单独配置API」一样默认折叠（`globalSectionOpen` / `freeSectionOpen` / `advancedOpen` 初始 false），折叠时表头仍显示「接管已开启/未开启」与运行状态徽标。启停读的是**已保存**配置，改动后须先「保存配置」。
- 去水印失败策略（用户确认）：自动降级为带水印地址并在日志/资产标注，绝不丢素材或中断生成。
- 浏览器内核（实测结论，勿再误判）：vendored `browser_client.py` 的候选链是 Playwright 内置 Chromium → 系统 Chrome → 系统 Edge → Brave，**本机无需 `playwright install chromium`**（cdn.playwright.dev 307 跳 storage.googleapis.com，国内约 0.1MB/s，179MB 拉不动）。`manager._find_browser()` 因此同时认可系统浏览器，`dependencies.chromium` 表示「有可用内核」并附 `browser_source`。
- 服务一直不 `live` 的历史根因：`DOUBAO_BROWSER_DATA` 缺省时 vendor 写 `~/.doubao_browser`（工作区外不可写）→ `launch_persistent_context` 秒失败 → 触发 300s 自动下载。现 `manager._build_env()` 恒设该变量，默认 `backend/temp/doubao_free/browser_data`（`backend/.gitignore` 已忽略 `temp/`）。
- 冒烟实测（未登录态）：`live=true`、`browser_name=Google Chrome (系统安装)`、`/v1/models` 返回 31 项且含 `doubao-2.1-turbo/-pro/doubao-think/doubao-expert`，与 `MODEL_CONFIG` 登记的免费模型名一致；`ready/logged_in=false` 属预期，需页面扫码或导入 Cookie。

## 安全与架构约束

- 禁止静态挂载整个代码目录：`/code` 静态挂载已收窄为仅暴露 `assets/result` 子目录，防止任务 JSON、会话数据、错误堆栈等敏感信息被任意下载。
- 路径遍历防护：所有接收 session_id/task_id 的接口必须校验 ID 格式为 `^[A-Za-z0-9_-]+$`，禁止直接拼接用户输入构造文件路径。
- 任务取消语义：线程池中的同步请求任务取消后需主动丢弃产物并标记费用无效，避免「取消成功」后任务仍在后台执行并产生费用。
- 依赖管理：仅保留 `pyproject.toml` + `uv.lock` 作为唯一依赖清单，移除冗余的 `requirements.txt`，保证环境可复现。
- 队列分级：按任务类型设置独立并发池，文本任务并发 2、视频任务并发 1，避免长耗时视频任务阻塞沙箱即时问答。
- 启动脚本：`launch.ps1` 新增虚拟环境依赖预检与后端日志落盘，崩溃时保留可查日志。

## 关键路径

- 后端根：`video-claw/video-claw/backend`
  - `core/cost_tracker.py`、`core/orchestrator.py`、`pipelines/runner.py`
  - `api/routers/sandbox.py`、`api/routers/sessions.py`、`api/routers/configuration.py`
  - `assets_store.py`、`models/config_model.py`、`config_defaults.py`
- 前端根：`video-claw/video-claw/frontend`
  - `components/HistoryPage.tsx`、`components/WorkflowPanel.tsx`、`components/pipelines/PipelinePage.tsx`、`components/Sandbox/Sandbox.tsx`
  - `components/stages/*.tsx`、`lib/cost.ts`、`lib/workflowApi.ts`、`app/settings/page.tsx`
  - `components/TaskStatusBadge.tsx`

## 产品宣传片（product_promo）接入 huashu-motion

- 渲染引擎从「Playwright 逐帧截镜头卡 + ffmpeg 拼接/混音」整体切换为工作区 `skill/huashu-motion`（`om render` 单文件影片工程）。
- 模板驱动：4 个真实模板 `keynote-ui`(t2_keynote_ui) / `kinetic-type`(y5_kinetic_type) / `whiteboard`(y3_whiteboard) / `vox-collage`(y2_vox)；`_resolve_template` = 显式 `params.template` > storyboard.template > 描述/语气关键词启发式 > keynote-ui。`_build_template_spec` 把 shots 映射为各模板 cue（hero→title、其余→card/point/draw/image，按 shot.image 下标去重分配真实图）。
- 工程落盘：`_prepare_images` 复制产品图到 `film/assets/images/img_N.ext`；`_prepare_template_project` 按 `templates/<id>/template.json` 的 `copy`（src→dest）拷贝 gsap/clip/grammar/字体，另拷 `runtime/om.js`→`vendor/om.js`（预览再拷 `runtime/om-engine.js`→`vendor/om-engine.js`）；`_build_template_html` 替换 `data-width/height`、canvas 尺寸、`clip-spec` JSON、title。
- 配乐：上传 `bgm_path` → `om sound <dir> --music <bgm>` 优先；否则 `music_track`（曲库 11 首 catalog.json，经 `om music use <id> <dir>`，失败 warning 并回退注入 `OM.music({product,seed})`）；否则合成配乐注入 `OM.music({product,seed})`。`_resolve_om_product` / 旧曲库别名仍保留用于合成方向。
- 渲染依赖 Node 22+ 与 ffmpeg/ffprobe（`_om_env()` 在 PATH 缺失时兜底 `D:\OTHER\tools`、`C:\ffmpeg`）；`om render` 产出 `out/*.mp4` 后移动到 `product_promo.mp4`，封面抽 1.5s 帧，镜头预览图按镜头入场时刻抽帧。所有 `om` 子进程调用必须走 `await utils.run_blocking(...)`（`run_pipeline_task` 在主事件循环上 `await`，同步 subprocess 会卡死 API）。
- 输出新增 `template`、`template_title`、`music_track`、`music_product`、`film_project`、`bgm_source`；`engine: "huashu-motion"`；storyboard.json 记录 template/music_track。
- 选项与预览：`GET /api/pipelines/product_promo/options` 返回 `{templates, music}`；`preview_film()` 把预览工程写到 `CODE_DIR/result/_preview/<token>/`（按 mtime 保留 24 个），返回 `/code/result/_preview/<token>/index.html`，页面头注入 `window.__omConfig={video:"live",lenient:true}` + `vendor/om-engine.js`。
- 前端：`frontend/public/om-player.js`（自 skill runtime 拷贝）；`ProductPromoEditor` 用 `<om-player src={previewUrl} controls loop autoplay muted>` 整片预览（同源 iframe，`/code/*` 由 Next rewrite 代理到后端），模板/配乐选择写入 preview/revise/save payload；`ProductPromoPage` 新增视觉模板卡片与配乐 select（persist key `pp:template`、`pp:musicTrack`），传 `template`/`music_track`。
- 自检：`backend/tests/test_product_promo_film.py`（配乐映射、options 4 模板 11 曲目、模板优先级、4 模板 spec cue/图片去重、模板 HTML 画幅/配乐/预览注入、preview_film 落盘返回 URL）。
- 本地启动：后端用 `backend/.venv/Scripts/python.exe api_server.py`（`.uv-python` 解释器没有 edge_tts，用它起的服务旁白会静默降级，占用 8000 端口时先 `Get-NetTCPConnection -LocalPort 8000` 查拥有者再重启）；前端 `npm run build` 后 `next start -p 3101`；两者需后台常驻（普通 Start-Process 在命令结束后会被回收）。

## 产品宣传片旁白（voice）

- 分镜每个 shot 新增 `voice`（旁白单句、句号结尾，prompt 限「场景时长×4.5 字」）；`_fallback_storyboard` / `_normalize_storyboard` / revise prompt 全部带上，`storyboard.json` 的 `shot_records` 保留。
- `_tts_config(params)`：从 `config.load_config()["tts"]` 读 provider/model/voice/speed（params 可覆盖）→ 直接复用设置页的语音合成配置；`_synthesize_narration()` 用 `pipelines.tts.generate_tts(text, output_path, *, provider, voice, speed, model)`（位置参数、返回路径字符串，不要按 dict 返回写）逐场景合成 → ffmpeg 转 48k 单声道、句间插 0.35s `anullsrc` 静音拼接成 `narration/narration.wav`。
- 注入方式：`om voice <film_dir> --audio narration.wav --text script.txt --asr off`（静音对齐打点），在 index.html 的 `#film` 内注入 `<audio id="om-voice">` + `om-cues`，`om render` 的 `film.media()` 自动把旁白混进成片；`params.narration is not False` 即默认开启，失败只 warning 并降级为无旁白。
- 已知：不上传真实 BGM、`music_track` 留自动时整条链路（旁白+合成配乐）实测通过；`om music use` 走 GitHub 下载曲库，本机网络下可能长时间阻塞（超时 600s 后回退合成配乐）。
- 前端：创作页 `pp:narration` 复选 + 传 `narration`；编辑器 `ProjectMeta.narration`、`EditorShot.voice` 与「旁白文案」输入框、旁白配音开关，preview/revise/save payload 均带 voice。
