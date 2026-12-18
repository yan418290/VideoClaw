"""豆包无水印取源逻辑（移植自 doubao-downloader 浏览器扩展）。

doubao2api 只从响应里读 ``image_ori`` / ``image_raw`` / ``image_thumb``，这三档都是
CDN 用 ImageX ``tplv-*-image_*_watermark`` 模板渲染过的带水印地址，且签名绑定整条
路径，剥参数或改模板必然失败。

doubao-downloader 之所以能拿到无水印素材，靠的是两条**字段级**通道：

1. 图片：同一条 creation 里其实还多带一个 ``image.image_ori_raw.url``（无水印原图）。
   扩展的做法是「选字段」而不是「改 URL」，并且只在该 URL 不含 ``watermark`` 时才采用。
2. 视频：刻意丢弃响应里的 ``download_url``（带水印可下载版），只保留 ``vid`` /
   ``node_id``，再用 ``/samantha/aispace/get_download_info`` 换 ``main_url`` 原片直链。
   这条链路只需要登录态 Cookie，不需要 a_bogus 之类的风控签名。

本模块只提供纯函数与请求构造函数；实际的同源请求由
``vendor.doubao2api.browser_client.BrowserClient`` 通过已登录的浏览器上下文发出。
"""

from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Optional, Tuple

# ── 上游 aispace 接口常量（与扩展 src/api/video.ts 保持一致）────────────────────
DOUBAO_ORIGIN = "https://www.doubao.com"
# 注意：aispace 系的 aid 是 497858，与聊天接口的 582478 不同
AID = "497858"
COMMON_QUERY = (
    f"aid={AID}&device_platform=web&samantha_web=1"
    "&use-olympus-account=1&version_code=20800&pkg_type=release_version"
)
HOMEPAGE_URL = f"{DOUBAO_ORIGIN}/samantha/aispace/homepage?{COMMON_QUERY}"
NODE_INFO_URL = f"{DOUBAO_ORIGIN}/samantha/aispace/node_info?{COMMON_QUERY}"
DOWNLOAD_INFO_URL = f"{DOUBAO_ORIGIN}/samantha/aispace/get_download_info?{COMMON_QUERY}"

CREATION_FOLDER_NAME = "我的创作"
NODE_TYPE_IMAGE = 4
NODE_TYPE_VIDEO = 6

# 带水印的 CDN 模板特征：tplv-xxx-image_dld_watermark / image_pre_watermark 等
_WATERMARK_MARKERS = ("watermark", "image_dld_", "image_pre_")
# 明确的无水印字段名（扩展验证过的唯一可靠字段）
_RAW_IMAGE_KEYS = ("image_ori_raw", "image_raw_ori", "ori_raw", "image_original")
# 已知的带水印字段，永远不作为无水印来源
_WATERMARKED_IMAGE_KEYS = ("image_ori", "image_preview", "image_thumb", "image_raw")

_NODE_ID_FIELDS = (
    "node_id", "creation_id", "resource_id", "item_id", "object_id",
    "media_id", "video_id", "file_id", "id",
)


def is_watermarked(url: str) -> bool:
    """判断一个媒体直链是否为带水印档位。"""
    if not url:
        return True
    lowered = url.lower()
    if "watermark" in lowered:
        return True
    # tplv 模板里出现下载/预览水印标记同样视为带水印
    return any(marker in lowered for marker in ("_dld_watermark", "_pre_watermark"))


def clean_url(url: Any) -> str:
    """归一化为可比较的 URL 字符串。"""
    if not isinstance(url, str):
        return ""
    return url.strip()


def _first_url(candidate: Any) -> str:
    """从 dict / list / str 混合结构里取出第一个可用 URL。

    豆包部分档位形如 ``{"url": "..."}``，部分形如 ``{"uri_list": [{"url": "..."}]}``，
    也有直接给字符串的情况。
    """
    if isinstance(candidate, str):
        return clean_url(candidate)
    if isinstance(candidate, list):
        for item in candidate:
            found = _first_url(item)
            if found:
                return found
        return ""
    if isinstance(candidate, dict):
        direct = clean_url(candidate.get("url"))
        if direct:
            return direct
        for key in ("uri_list", "url_list", "urls", "main_url"):
            found = _first_url(candidate.get(key))
            if found:
                return found
    return ""


def pick_clean_image_url(image: Any) -> Tuple[str, str]:
    """从 creation 的 image 结构里挑出无水印原图地址。

    返回 ``(url, source)``，source ∈ {"image_ori_raw", "raw_field", ""}；
    空 source 表示没有拿到无水印图，调用方应退回带水印地址并标注降级。
    """
    if not isinstance(image, dict):
        url = _first_url(image)
        return ("", "") if is_watermarked(url) else (url, "image_field")

    # 1) 首选：扩展验证过的 image_ori_raw（并且再校验一次 URL 不含 watermark）
    for key in _RAW_IMAGE_KEYS:
        url = _first_url(image.get(key))
        if url and not is_watermarked(url):
            return url, "image_ori_raw" if key == _RAW_IMAGE_KEYS[0] else f"raw:{key}"

    # 2) 兜底：任何字段名里带 raw/original/origin 且 URL 无水印特征的档位
    for key, value in image.items():
        if not isinstance(key, str):
            continue
        lowered = key.lower()
        if lowered in _WATERMARKED_IMAGE_KEYS:
            continue
        if not any(tag in lowered for tag in ("raw", "origin", "no_watermark")):
            continue
        url = _first_url(value)
        if url and not is_watermarked(url):
            return url, f"raw:{key}"

    return "", ""


def pick_watermarked_image_url(image: Any) -> str:
    """取带水印档位，用于降级（保证素材不丢）。"""
    if not isinstance(image, dict):
        return _first_url(image)
    for key in _WATERMARKED_IMAGE_KEYS:
        url = _first_url(image.get(key))
        if url:
            return url
    for value in image.values():
        url = _first_url(value)
        if url:
            return url
    return ""


def pick_clean_video_url(item: Any) -> Tuple[str, str]:
    """从视频 creation 里挑无水印地址。

    优先级：``video_model.video_list[].main_url``（已解码，原片）→ 任何不含水印特征的
    url 字段；``download_url`` 是带水印的可下载版，除非万不得已不用。
    """
    if not isinstance(item, dict):
        return "", ""

    video_model = item.get("video_model")
    if isinstance(video_model, dict):
        video_list = video_model.get("video_list")
        if isinstance(video_list, dict):
            video_list = list(video_list.values())
        if isinstance(video_list, list):
            best, best_entry = "", None
            for entry in video_list:
                if not isinstance(entry, dict):
                    continue
                url = clean_url(entry.get("main_url")) or _first_url(entry)
                if url and not is_watermarked(url):
                    # 分辨率更高的档位优先
                    if not best or _play_back_rate(entry) >= _play_back_rate(best_entry):
                        best, best_entry = url, entry
            if best:
                return best, "video_model.main_url"

    for key in ("video_url", "url", "play_url", "src"):
        url = _first_url(item.get(key))
        if url and not is_watermarked(url):
            return url, f"field:{key}"
    return "", ""


def _play_back_rate(entry: Any) -> float:
    if isinstance(entry, str):
        match = re.search(r"(\d+)[pP]", entry)
        return float(match.group(1)) if match else 0.0
    if isinstance(entry, dict):
        for key in ("play_back_rate", "definition", "resolution", "rate"):
            value = entry.get(key)
            try:
                return float(re.sub(r"[^0-9.]", "", str(value)) or 0)
            except Exception:
                continue
    return 0.0


def pick_watermarked_video_url(item: Any) -> str:
    """视频降级取源：download_url → video_url/url。"""
    if not isinstance(item, dict):
        return ""
    for key in ("download_url", "video_url", "url"):
        url = _first_url(item.get(key))
        if url:
            return url
    return ""


def extract_media_ids(item: Any) -> Dict[str, str]:
    """从 creation item 里尽量挖出可用于 aispace 换源的标识。

    ``vid`` 需要 homepage→node_info 两步才能映射成 node_id；
    ``node_id`` 可以直接换 main_url（扩展优先走这条，能省两次请求并绕开 50 条上限）。
    """
    ids: Dict[str, str] = {}
    if not isinstance(item, dict):
        return ids

    def visit(node: Any, depth: int = 0) -> None:
        if depth > 4 or not isinstance(node, dict):
            return
        for key in _NODE_ID_FIELDS:
            value = node.get(key)
            if isinstance(value, (str, int)) and not ids.get(key):
                text = str(value).strip()
                if text and len(text) >= 6:
                    ids[key] = text
        for field in ("video", "creation", "image", "media"):
            child = node.get(field)
            if isinstance(child, dict):
                visit(child, depth + 1)
        if "vid" not in ids:
            vid = node.get("vid")
            if isinstance(vid, (str, int)) and str(vid).strip():
                ids["vid"] = str(vid).strip()

    visit(item)
    if "node_id" not in ids and ids.get("creation_id"):
        ids["node_id"] = ids["creation_id"]
    return ids


# ── 上游请求构造（与扩展保持一致的 body 结构）───────────────────────────────────
def homepage_payload() -> Dict[str, Any]:
    """AI 空间根目录，用来定位「我的创作」文件夹 id。"""
    return {}


def node_info_payload(folder_id: str) -> Dict[str, Any]:
    """列「我的创作」子节点，把 vid 映射成 node_id（扩展固定 size=50）。"""
    return {
        "node_id": folder_id,
        "need_full_path": True,
        "size": 50,
        "sort_param": {"need_sort_config": True, "sort_order": 1, "sort_type": 0},
    }


def download_info_payload(node_id: str) -> Dict[str, Any]:
    """按 node_id 换无水印原片直链。"""
    return {"requests": [{"node_id": str(node_id).strip()}]}


def find_creation_folder_id(payload: Any) -> str:
    """从 homepage 响应里取「我的创作」文件夹 id。"""
    children = _payload_children(payload)
    for child in children:
        if isinstance(child, dict) and child.get("name") == CREATION_FOLDER_NAME:
            node = child.get("id")
            if node:
                return str(node)
    # 目录名本地化/变更时退化为 directory_type=5 的节点
    for child in children:
        if isinstance(child, dict):
            content = child.get("content") or {}
            if isinstance(content, dict) and content.get("directory_type") == 5:
                node = child.get("id")
                if node:
                    return str(node)
    return ""


def find_node_id_by_vid(payload: Any, vid: str) -> str:
    """从 node_info 响应里按 key===vid 找 node_id。"""
    target = str(vid).strip()
    for child in _payload_children(payload):
        if isinstance(child, dict) and str(child.get("key", "")).strip() == target:
            node = child.get("id")
            if node:
                return str(node)
    return ""


def extract_main_url(payload: Any) -> str:
    """从 get_download_info 响应里取 ``data.download_infos[0].main_url``。"""
    if not isinstance(payload, dict):
        return ""
    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    infos = data.get("download_infos")
    if not isinstance(infos, list):
        return ""
    for info in infos:
        if not isinstance(info, dict):
            continue
        url = clean_url(info.get("main_url")) or _first_url(info)
        if url:
            return url
    return ""


def _payload_children(payload: Any) -> List[Any]:
    if not isinstance(payload, dict):
        return []
    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    children = data.get("children")
    return children if isinstance(children, list) else []


def check_upstream_error(payload: Any) -> Tuple[bool, str]:
    """aispace 接口用 code!=0 表示失败（例如 403 无权访问作品）。"""
    if not isinstance(payload, dict):
        return True, "invalid_response"
    code = payload.get("code")
    if code is None or code == 0:
        return False, ""
    return True, str(payload.get("message") or f"code={code}")


def annotate(
    target: Dict[str, Any],
    url: str,
    source: str,
    *,
    requested: bool,
    note: str = "",
) -> Dict[str, Any]:
    """给结果对象打上无水印标注，供上层（资产/日志/前端）展示。

    - ``watermark_removed``：本次是否真的拿到了无水印素材
    - ``watermark_source``：命中的字段/接口，便于排查
    - ``watermark_note``：降级原因（自动降级并标注，而不是中断生成）
    """
    target["url"] = url
    removed = bool(requested) and bool(source)
    target["watermark_removed"] = removed
    target["watermark_source"] = source or ""
    if requested and not removed:
        target["watermark_note"] = note or "未取到无水印源，已退回豆包带水印地址"
    elif not requested:
        target["watermark_note"] = "未开启去水印"
    else:
        target["watermark_note"] = ""
    return target


def iter_candidates(items: Iterable[Any]) -> Iterable[Any]:
    for item in items or []:
        yield item
