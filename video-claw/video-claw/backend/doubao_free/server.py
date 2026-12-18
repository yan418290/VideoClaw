"""免费版豆包服务子进程入口。

VideoClaw 后端通过 ``python -m doubao_free.server`` 拉起本入口，全部运行参数走
环境变量（由 ``doubao_free.manager`` 注入），因此本文件只负责补齐安全默认值并把
控制权交给 vendored 的 unified_server。

安全默认值说明：
- 只监听 127.0.0.1，避免把逆向账号态暴露到局域网。
- 关闭自动打开浏览器，避免子进程在无人值守时弹出窗口。
- 默认开启去水印（图片 + 视频）。
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _ensure_import_path() -> None:
    """保证 ``doubao_free`` 包可导入（vendored 代码依赖 ``from doubao_free import watermark``）。"""
    text = str(BACKEND_DIR)
    if text not in sys.path:
        sys.path.insert(0, text)


def _apply_secure_defaults() -> None:
    os.environ.setdefault("DOUBAO_HOST", "127.0.0.1")
    os.environ.setdefault("DOUBAO_PORT", "9190")
    os.environ.setdefault("DOUBAO_RPM_LIMIT", "20")
    os.environ.setdefault("DOUBAO_AUTO_OPEN_BROWSER", "false")
    os.environ.setdefault("DOUBAO_AUTO_OPEN", "false")
    os.environ.setdefault("DOUBAO_ALLOW_UNPROTECTED_BIND", "false")
    os.environ.setdefault("ALLOW_UNPROTECTED_BIND", "false")
    os.environ.setdefault("DOUBAO_STRIP_WATERMARK", "true")
    os.environ.setdefault("DOUBAO_STRIP_WATERMARK_VIDEO", "true")
    # 免费版默认即用即焚，避免污染用户网页端聊天历史
    os.environ.setdefault("DOUBAO_AUTO_DELETE_CONV", "true")


def main() -> None:
    _ensure_import_path()
    _apply_secure_defaults()
    logging_target = os.environ.get("DOUBAO_LOG_LEVEL", "INFO").upper()
    try:
        import logging

        logging.basicConfig(
            level=getattr(logging, logging_target, logging.INFO),
            format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
            stream=sys.stdout,
        )
    except Exception:  # noqa: BLE001
        pass

    from .vendor.doubao2api.unified_server import run_server

    run_server()


if __name__ == "__main__":
    main()
