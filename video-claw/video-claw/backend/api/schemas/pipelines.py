from typing import Any, Dict, Literal, Optional

from pydantic import BaseModel, Field


class StandardPipelineRequest(BaseModel):
    text: str = Field(..., description="Topic or fixed narration script")
    mode: str = "copy"
    title: Optional[str] = None
    segment_count: Optional[int] = Field(None, ge=1, le=20, description="Target narration segment count for inspiration mode")
    n_scenes: int = 5
    split_mode: str = "paragraph"
    llm_model: str
    image_model: str
    video_model: Optional[str] = None
    video_mode: str = Field("image_concat", description="image_concat or dynamic_video")
    video_ratio: str = "9:16"
    image_resolution: str = "1080P"
    video_resolution: Optional[str] = None
    style_control: Optional[str] = None
    generate_audio: bool = True
    generate_videos: bool = False
    enable_subtitles: bool = False
    subtitle_render_mode: Literal["postprocess", "image_model"] = "postprocess"
    subtitle_template: Optional[str] = None
    subtitle_template_fields: Optional[Dict[str, str]] = None
    template_media_kind: Literal["image", "video"] = "image"
    video_duration: int = 5
    tts_provider: str = "mimo"
    tts_model: str = "mimo-v2.5-tts"
    tts_voice: str = "mimo_default"
    tts_speed: float = 1.0
    negative_prompt: Optional[str] = None
    watermark: Optional[bool] = None
    generate_audio_native: Optional[bool] = None


class ActionTransferPipelineRequest(BaseModel):
    prompt_text: str
    image_path: str
    video_path: str
    video_model: str
    duration: int = 5
    video_ratio: str = "9:16"
    video_resolution: Optional[str] = None
    resolution: Optional[str] = None
    negative_prompt: Optional[str] = None
    watermark: Optional[bool] = None
    prompt_extend: Optional[bool] = None


class DigitalHumanPipelineRequest(BaseModel):
    mode: str = "customize"
    character_image_path: str
    goods_image_path: Optional[str] = None
    goods_title: Optional[str] = None
    goods_text: Optional[str] = None
    llm_model: str
    image_model: str
    image_resolution: str = "1080P"
    video_model: str
    duration: int = 5
    video_ratio: str = "9:16"
    video_resolution: Optional[str] = None
    resolution: Optional[str] = None
    tts_provider: str = "mimo"
    tts_model: str = "mimo-v2.5-tts"
    tts_voice: str = "mimo_default"
    tts_speed: float = 1.0
    negative_prompt: Optional[str] = None
    watermark: Optional[bool] = None
    prompt_extend: Optional[bool] = None


class ShortDramaPipelineRequest(BaseModel):
    product_name: str
    product_image_path: Optional[str] = None
    extra_requirements: Optional[str] = None
    drama_type: str = "AI选择"
    llm_model: str
    image_model: str
    image_resolution: str = "1080P"
    video_model: str
    duration: int = 10
    video_ratio: str = "4:3"
    video_resolution: Optional[str] = None
    resolution: Optional[str] = None
    negative_prompt: Optional[str] = None
    watermark: Optional[bool] = None
    prompt_extend: Optional[bool] = None
    # 超过模型单段上限时是否自动分段接力生成
    segment_on_overflow: bool = True
    # 是否启用联网/资料调研增强（P2）
    enable_research: Optional[bool] = None
    # 是否生成钩子 A/B 变体（P1）
    enable_hook_ab: Optional[bool] = None


class ProductPromoPipelineRequest(BaseModel):
    product_name: str
    product_description: Optional[str] = None
    target_audience: Optional[str] = None
    tone: Optional[str] = None
    cta: Optional[str] = None
    brand_color: Optional[str] = None
    brand_name: Optional[str] = None
    ratio: Literal["16:9", "9:16", "1:1"] = "16:9"
    duration: Optional[int] = Field(None, ge=10, le=120)
    product_images: list[str] = Field(default_factory=list)
    # 上传的产品资料附件（Word/TXT/MD/PDF），由后端提取正文并入产品描述
    attachment_files: list[str] = Field(default_factory=list)
    bgm_path: Optional[str] = None
    # huashu-motion 视觉模板（auto 或不填由导演智能体按产品/描述选择）
    template: Optional[str] = None
    # huashu-motion 曲库曲目 id（auto、不填或上传了自有配乐时走自动合成）
    music_track: Optional[str] = None
    # 旁白配音：默认开，使用「设置 → 语音合成」的配置；false 关闭
    narration: Optional[bool] = None
    # 分镜编辑器回传的分镜方案；提供后跳过智能体生成，直接按该分镜重渲染
    storyboard: Optional[Dict[str, Any]] = None


class ProductPromoPreviewRequest(BaseModel):
    # huashu-motion 模板整片预览：落盘预览工程，返回可播放的预览 URL
    storyboard: Dict[str, Any]
    product_images: list[str] = Field(default_factory=list)
    brand_color: str = ""
    brand_name: str = ""
    product_name: str = ""
    product_description: str = ""
    tone: str = ""
    cta: str = ""
    ratio: Literal["16:9", "9:16", "1:1"] = "16:9"
    duration: Optional[int] = None
    template: Optional[str] = None


class ProductPromoThumbnailRequest(BaseModel):
    paths: list[str] = Field(default_factory=list)


class ProductPromoReviseRequest(BaseModel):
    instruction: str
    storyboard: Dict[str, Any]
    product_name: Optional[str] = None
    product_description: Optional[str] = None
    target_audience: Optional[str] = None
    tone: Optional[str] = None
    cta: Optional[str] = None
    ratio: Literal["16:9", "9:16", "1:1"] = "16:9"
    duration: Optional[int] = Field(None, ge=10, le=120)
    product_images: list[str] = Field(default_factory=list)
    template: Optional[str] = None


class TalkExplainerPipelineRequest(BaseModel):
    topic: str
    audience: Optional[str] = None
    tone: Optional[str] = None
    # 可选：用户自带口播稿；提供后按稿拆分镜，不依赖智能体生成
    narration: Optional[str] = None
    # 可选：原始文章 / 文本；提供后由智能体改写成口播稿再生成分镜
    source_text: Optional[str] = None
    accent_color: Optional[str] = None
    brand_name: Optional[str] = None
    ratio: Literal["16:9", "9:16", "1:1"] = "16:9"
    duration: Optional[int] = Field(None, ge=15, le=300)
    references: list[str] = Field(default_factory=list)
    # 可选：视频素材，按上传顺序依次作为前若干个分镜的画面
    videos: list[str] = Field(default_factory=list)
    # 上传的讲解资料附件（Word/TXT/MD/PDF），由后端提取正文并入讲解文本
    attachment_files: list[str] = Field(default_factory=list)
    bgm_path: Optional[str] = None
    tts_provider: str = "mimo"
    tts_model: Optional[str] = None
    tts_voice: str = "mimo_default"
    tts_speed: float = 1.0
    subtitle: bool = True
    # 分镜编辑器回传的分镜方案；提供后跳过智能体生成，直接按该分镜重渲染
    storyboard: Optional[Dict[str, Any]] = None


class TalkExplainerPreviewRequest(BaseModel):
    shot: Dict[str, Any]
    references: list[str] = Field(default_factory=list)
    accent_color: str = "#4a7dff"
    brand_name: str = "口播讲解"
    ratio: Literal["16:9", "9:16", "1:1"] = "9:16"
    progress_start: float = 0.0
    progress_end: float = 1.0


class TalkExplainerThumbnailRequest(BaseModel):
    paths: list[str] = Field(default_factory=list)


class ShortDramaSessionCreateRequest(ShortDramaPipelineRequest):
    # 创建会话后是否立即运行「分段规划」步骤
    auto_start: bool = True


class ShortDramaStepRunRequest(BaseModel):
    # 重新生成时追加的额外要求（如「结尾多给产品 2 秒特写」）
    instruction: Optional[str] = None
    # 视觉素材步骤可只重生成其中一项：product_reference / hook_first_frame / cover
    item: Optional[str] = None
    # 分段成片步骤可只重生成其中一段（0-based）
    segment_index: Optional[int] = Field(None, ge=0)


class ShortDramaArtifactPatchRequest(BaseModel):
    artifact: Any


class ShortDramaCancelRequest(BaseModel):
    # 可选：仅允许取消指定步骤，留空则取消当前运行的步骤
    step: Optional[str] = None


class ShortDramaParamsUpdateRequest(BaseModel):
    params: Dict[str, Any]


class VibeSessionCreateRequest(BaseModel):
    idea: str
    requirements: Optional[str] = None
    template: str = "auto"
    duration: str = "quick"
    tier: str = "basic"
    style_key: Optional[str] = "auto"
    style_mode: str = "library"
    custom_style: Optional[Dict[str, Any]] = None
    techniques: Optional[list] = None
    ratio: str = "16:9"
    narration_mode: str = "voice"
    tts_provider: Optional[str] = None
    tts_voice: Optional[str] = None
    tts_speed: Optional[float] = None
    tts_model: Optional[str] = None
    image_model: Optional[str] = None
    image_resolution: Optional[str] = None
    video_model: Optional[str] = None
    video_resolution: Optional[str] = None
    bgm: Optional[str] = None
    auto_start: bool = True


class VibeStepRunRequest(BaseModel):
    instruction: Optional[str] = None
    item: Optional[str] = None


class VibeArtifactPatchRequest(BaseModel):
    artifact: Any


class VibeCancelRequest(BaseModel):
    step: Optional[str] = None


class VibeParamsUpdateRequest(BaseModel):
    params: Dict[str, Any]


class GenericPipelineRequest(BaseModel):
    params: Dict[str, Any]
