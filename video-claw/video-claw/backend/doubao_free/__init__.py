"""豆包免费版 API（doubao2api 逆向 + doubao-downloader 去水印）融合层。

- ``vendor.doubao2api``：原样移植的 OpenAI 兼容服务端，已在解析层接上去水印取源。
- ``watermark``：从 doubao-downloader 移植的无水印取源纯函数。
- ``server``：子进程入口，读取环境变量后启动 vendored unified_server。
- ``manager``：VideoClaw 后端侧的托管器（启动/探活/停止/代理登录）。
"""

from .watermark import (  # noqa: F401
    DOWNLOAD_INFO_URL,
    HOMEPAGE_URL,
    NODE_INFO_URL,
    annotate,
    check_upstream_error,
    extract_main_url,
    extract_media_ids,
    is_watermarked,
    pick_clean_image_url,
    pick_clean_video_url,
    pick_watermarked_image_url,
    pick_watermarked_video_url,
)

PROVIDER_NAME = "doubao_free"
DEFAULT_PORT = 9190
