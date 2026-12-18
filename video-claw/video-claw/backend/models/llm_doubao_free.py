"""豆包免费版文本客户端：走本机逆向服务的 OpenAI 兼容 ``/v1/chat/completions``。

与其它 LLM 后端保持同样的 ``query(prompt, image_urls, model, web_search) -> str`` 约定，
便于 ``LLM.query`` 直接分支复用。豆包逆向接口不支持联网检索，
``web_search=True`` 时忽略该开关（由调用方的提示词决定是否检索）。
"""

from __future__ import annotations

import logging
import time
from typing import List, Optional

from .doubao_free_common import DoubaoFreeAPI, to_data_uri

logger = logging.getLogger(__name__)

SYSTEM_PROMPT = "You are a helpful assistant."
MAX_ATTEMPTS = 3
RETRY_WAIT = 3.0


class DoubaoFreeLLM:
    def __init__(self, base_url: str = "", api_key: str = "", timeout: Optional[int] = None):
        self._api = DoubaoFreeAPI("text")
        if timeout:
            self._api.timeout = int(timeout)

    def query(
        self,
        prompt: str,
        image_urls: Optional[List[str]] = None,
        model: str = "",
        web_search: bool = False,
    ) -> str:
        content = [{"type": "text", "text": prompt}]
        for url in image_urls or []:
            data_uri = to_data_uri(str(url))
            if data_uri:
                content.append({"type": "image_url", "image_url": {"url": data_uri}})

        payload = {
            "model": model or self._api.default_model or "doubao-2.1-turbo",
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": content},
            ],
            "stream": False,
        }
        if web_search:
            logger.info("豆包免费版不支持联网检索，已忽略 web_search 开关")

        last_error: Optional[Exception] = None
        for attempt in range(1, MAX_ATTEMPTS + 1):
            try:
                data = self._api.post("/v1/chat/completions", payload)
                choices = data.get("choices") or []
                text = str(((choices[0] or {}).get("message") or {}).get("content") or "").strip()
                if text:
                    return text
                last_error = RuntimeError(f"豆包免费版返回空内容：{data}")
            except Exception as exc:  # noqa: BLE001
                last_error = exc
            if attempt < MAX_ATTEMPTS:
                logger.warning("豆包免费文本第 %d 次失败：%s", attempt, last_error)
                time.sleep(RETRY_WAIT)
        raise RuntimeError(f"豆包免费版文本调用失败：{last_error}")
