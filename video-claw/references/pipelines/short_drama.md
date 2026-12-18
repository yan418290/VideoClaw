# 微短剧带货 Pipeline

输入产品/店铺名称与短剧类型，自动完成「选题调研 → 创意方案 → 质检 → 首帧/封面 → 逐段视频 → 拼接」全流程，产出微短剧剧情带货视频。总时长可自定义，超过当前视频模型单段上限时自动分段接力（末帧续接 + 拼接）。

## 接口

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/pipelines/short_drama/tasks` | 创建任务 |
| GET | `/api/tasks/{task_id}` | 查询任务与产物 |
| GET | `/api/tasks/{task_id}/events` | 订阅进度事件 |

## 入参

| 字段 | 必填 | 说明 |
|------|------|------|
| `product_name` | 是 | 产品 / 品牌 / 店铺名称 |
| `product_image_path` | 否 | 产品参考图（先调上传接口拿到路径） |
| `extra_requirements` | 否 | 产品卖点 / 目标用户群 / 其他要求 |
| `drama_type` | 否 | 默认 `AI选择`；可选 `反转逆袭`、`霸道总裁`、`闺蜜种草`、`家庭伦理`、`悬疑探案`、`搞笑沙雕`、`情感治愈`、`职场爽剧`、`测评打假`、`夫妻婆媳`、`古装宫斗` |
| `llm_model` | 是 | 创意方案与文案模型 |
| `image_model` | 是 | 首帧 / 封面图模型 |
| `image_resolution` | 否 | 默认 `1080P` |
| `video_model` | 是 | 视频模型 |
| `duration` | 否 | 视频总时长（秒），默认 10，**不设总时长上限**；受模型单段能力约束 |
| `video_ratio` | 否 | 默认 `4:3` |
| `video_resolution` | 否 | 视频分辨率 |
| `negative_prompt` | 否 | 不传则使用内置默认负面词 |
| `segment_on_overflow` | 否 | 默认 `true`；总时长超过模型单段上限时是否自动分段接力 |
| `enable_research` | 否 | 是否启用资料调研增强，默认开启 |
| `enable_hook_ab` | 否 | 是否生成开场钩子 A/B 变体，默认开启 |

## 时长与分段规则

1. 模型单段能力由模型 metadata 的 `capabilities.duration` 决定（`min` / `max` / `values`）。
2. 连续区间模型：单段时长在 `min`–`max` 之间自由取值。
3. 离散档位模型（如仅支持 5/10 秒）：自动吸附到最近可用档位。
4. 总时长超过单段上限：按最长合法档位铺满，最后一段吸附到最近档位；每段生成后用末帧作为下一段首帧，最后统一拼接。
5. 前端在点击「生成」时会弹出提示确认；直接调用 API 时按 `segment_on_overflow` 处理。

## 产物

| 文件 | 说明 |
|------|------|
| `proposal.json` | 完整创意方案（分析、分镜节拍、角色一致性锚点、标题标签） |
| `research.json` | 资料调研结果（启用时） |
| `review.json` | 质检结果（问题、警告、违禁词改写记录） |
| `hook_variants.json` | 开场钩子 A/B 变体（启用时） |
| `product_reference.png` / `hook_first_frame.png` / `cover.png` | 产品参考图 / 钩子首帧 / 封面 |
| `video_prompt_seg{n}.txt` | 第 n 段视频提示词（单段时为 `video_prompt.txt`） |
| `segment_{n}.mp4` / `segment_{n}_last.jpg` | 分段视频 / 分段末帧 |
| `final.mp4` | 最终成片（多段时自动拼接） |
| `titles_tags.json` | 标题与标签 |
| `production_plan.md` | 生产清单（拍摄 / 素材 / 发布建议） |

## 注意

- 创意方案会自动做广告法高风险词改写与质检；改写记录见 `review.json`。
- 人物形象由提示词文字描述固定，不单独生成角色参考图；`characters.consistency_anchor` 保证全片一致。
- 「AI选择」允许模型给出列表之外、更贴合产品的短剧类型。
