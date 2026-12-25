"""我的资产：统一管理用户上传与项目创作过程中产生的素材。

资产文件统一存放在 ``CODE_DIR/assets/files`` 下，通过 ``/code/assets/files/...`` 访问；
资产元数据保存在 ``CODE_DIR/assets/index.json``，每个资产拥有固定编号 ``AST-0001``。
"""

from __future__ import annotations

import ipaddress
import json
import logging
import os
import shutil
import socket
import threading
import time
import urllib.parse
import urllib.request
import uuid
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional

from config import settings

logger = logging.getLogger(__name__)

ASSETS_DIR = os.path.join(settings.CODE_DIR, "assets")
ASSETS_FILES_DIR = os.path.join(ASSETS_DIR, "files")
ASSETS_INDEX_PATH = os.path.join(ASSETS_DIR, "index.json")

CATEGORIES = {
    "character": "人物",
    "prop": "物品",
    "scene": "场景",
    "voice": "声音",
    "other": "其他",
}

KIND_BY_EXT = {
    ".png": "image", ".jpg": "image", ".jpeg": "image", ".webp": "image",
    ".bmp": "image", ".gif": "image",
    ".mp4": "video", ".mov": "video", ".avi": "video", ".mkv": "video",
    ".webm": "video",
    ".mp3": "audio", ".wav": "audio", ".m4a": "audio", ".aac": "audio",
    ".flac": "audio", ".ogg": "audio",
}

MEDIA_EXTS = set(KIND_BY_EXT.keys())

_lock = threading.RLock()


# ───────────────────────── 基础读写 ─────────────────────────

def ensure_assets_dirs() -> None:
    os.makedirs(ASSETS_FILES_DIR, exist_ok=True)


def _now_iso() -> str:
    return datetime.now().isoformat()


def _load_index() -> Dict[str, Any]:
    ensure_assets_dirs()
    with _lock:
        if os.path.exists(ASSETS_INDEX_PATH):
            try:
                with open(ASSETS_INDEX_PATH, "r", encoding="utf-8") as f:
                    data = json.load(f)
                if isinstance(data, dict) and isinstance(data.get("items"), list):
                    data.setdefault("next_number", _max_number(data["items"]) + 1)
                    return data
            except Exception:
                logger.warning("Failed to load assets index, recreating", exc_info=True)
        return {"version": 1, "next_number": 1, "items": []}


def _save_index(data: Dict[str, Any]) -> None:
    ensure_assets_dirs()
    with _lock:
        tmp_path = f"{ASSETS_INDEX_PATH}.{uuid.uuid4().hex}.tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp_path, ASSETS_INDEX_PATH)


def _max_number(items: Iterable[Dict[str, Any]]) -> int:
    maximum = 0
    for item in items:
        try:
            maximum = max(maximum, int(item.get("number") or 0))
        except (TypeError, ValueError):
            continue
    return maximum


def _normalize_category(category: Optional[str]) -> str:
    value = (category or "other").strip().lower()
    return value if value in CATEGORIES else "other"


def _kind_from_ext(ext: str) -> str:
    return KIND_BY_EXT.get(ext.lower(), "file")


def _asset_url(filename: str) -> str:
    return f"/code/assets/files/{urllib.parse.quote(filename)}"


def _public(asset: Dict[str, Any]) -> Dict[str, Any]:
    item = dict(asset)
    item["category_label"] = CATEGORIES.get(item.get("category", "other"), "其他")
    item["exists"] = bool(item.get("path") and os.path.exists(item["path"]))
    return item


# ───────────────────────── 路径解析 ─────────────────────────

def _assert_safe_remote_url(url: str) -> bool:
    """阻断 SSRF：资产来源 URL 指向内网 / 回环 / 链路本地 / 保留地址时返回 False。"""
    try:
        host = urllib.parse.urlparse(url).hostname
    except ValueError:
        return False
    if not host:
        return False
    try:
        addrs = {info[4][0] for info in socket.getaddrinfo(host, None)}
    except OSError:
        return True  # 无法解析则由后续连接报错，无法发起有效内网访问
    for ip in addrs:
        try:
            addr = ipaddress.ip_address(ip)
        except ValueError:
            continue
        if (
            addr.is_private or addr.is_loopback or addr.is_link_local
            or addr.is_reserved or addr.is_multicast or addr.is_unspecified
        ):
            return False
    return True


def _is_within_data_dir(path: str) -> bool:
    """校验路径（realpath 后）位于用户数据目录内，杜绝绝对路径与 ../ 穿越。"""
    try:
        real = os.path.realpath(path)
    except OSError:
        return False
    try:
        return os.path.commonpath([real, os.path.realpath(settings.DATA_DIR)]) == os.path.realpath(settings.DATA_DIR)
    except ValueError:
        return False


def resolve_source_path(source: str) -> Optional[str]:
    """将前端传入的路径 / URL 解析为本地绝对路径；无法解析时返回 None。"""
    if not source:
        return None
    raw = source.strip()
    if raw.startswith("http://") or raw.startswith("https://"):
        if not _assert_safe_remote_url(raw):
            logger.warning("Blocked asset source pointing to internal address: %s", raw)
            return None
        return _download_remote(raw)

    if raw.startswith("/code/"):
        raw = os.path.join(settings.CODE_DIR, raw[len("/code/"):].lstrip("/"))

    candidates = [raw]
    if not os.path.isabs(raw):
        candidates.extend([
            os.path.join(settings.DATA_DIR, raw),
            os.path.join(settings.CODE_DIR, raw),
            os.path.join(settings.TEMP_DIR, raw),
            os.path.join(settings.DATA_DIR, "code", raw),
        ])
    for candidate in candidates:
        if not _is_within_data_dir(candidate):
            continue
        if os.path.exists(candidate):
            return candidate
    return None


def _download_remote(url: str) -> Optional[str]:
    try:
        ensure_assets_dirs()
        parsed = urllib.parse.urlparse(url)
        ext = os.path.splitext(parsed.path)[1].lower() or ".bin"
        tmp_name = f"download_{uuid.uuid4().hex}{ext}"
        tmp_path = os.path.join(settings.TEMP_DIR, tmp_name)
        os.makedirs(settings.TEMP_DIR, exist_ok=True)
        with urllib.request.urlopen(url, timeout=60) as resp, open(tmp_path, "wb") as out:
            shutil.copyfileobj(resp, out)
        return tmp_path
    except Exception:
        logger.warning("Failed to download asset source: %s", url, exc_info=True)
        return None


def path_to_url(path: Optional[str]) -> str:
    """把项目内文件路径转换为浏览器可访问的 /code/... URL。"""
    if not path:
        return ""
    absolute = os.path.abspath(path)
    code_dir = os.path.abspath(settings.CODE_DIR)
    try:
        if os.path.commonpath([absolute, code_dir]) == code_dir:
            rel = os.path.relpath(absolute, code_dir).replace("\\", "/")
            return f"/code/{rel}"
    except ValueError:
        pass
    try:
        base_dir = os.path.abspath(settings.DATA_DIR)
        if os.path.commonpath([absolute, base_dir]) == base_dir:
            rel = os.path.relpath(absolute, base_dir).replace("\\", "/")
            return f"/{rel}"
    except ValueError:
        pass
    return ""


# ───────────────────────── 资产 CRUD ─────────────────────────

def list_assets(category: Optional[str] = None, query: Optional[str] = None) -> Dict[str, Any]:
    data = _load_index()
    items = [_public(item) for item in data["items"]]
    if category and category != "all":
        items = [item for item in items if item.get("category") == _normalize_category(category)]
    if query:
        needle = query.strip().lower()
        items = [
            item for item in items
            if needle in (item.get("name") or "").lower()
            or needle in (item.get("id") or "").lower()
            or needle in (item.get("description") or "").lower()
        ]
    items.sort(key=lambda item: item.get("number") or 0, reverse=True)
    counts = {key: 0 for key in CATEGORIES}
    for item in data["items"]:
        key = item.get("category") or "other"
        counts[key] = counts.get(key, 0) + 1
    return {
        "items": items,
        "total": len(items),
        "counts": counts,
        "categories": [{"key": key, "label": label} for key, label in CATEGORIES.items()],
    }


def _next_asset_number(data: Dict[str, Any]) -> int:
    number = int(data.get("next_number") or 1)
    data["next_number"] = number + 1
    return number


def _store_copy(source_path: str, number: int, original_name: str) -> Dict[str, str]:
    ensure_assets_dirs()
    ext = os.path.splitext(original_name or "")[1].lower()
    if not ext:
        ext = os.path.splitext(source_path)[1].lower()
    safe_stem = f"AST-{number:04d}_{uuid.uuid4().hex[:8]}"
    filename = f"{safe_stem}{ext}"
    dest = os.path.join(ASSETS_FILES_DIR, filename)
    shutil.copy2(source_path, dest)
    return {"filename": filename, "path": dest, "url": _asset_url(filename)}


def create_asset(
    source_path: str,
    *,
    category: str = "other",
    name: Optional[str] = None,
    description: str = "",
    source_type: str = "manual",
    source_label: str = "",
    origin_path: str = "",
    voice: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    resolved = resolve_source_path(source_path)
    if not resolved or not os.path.isfile(resolved):
        raise FileNotFoundError(f"资产来源文件不存在: {source_path}")

    with _lock:
        data = _load_index()
        number = _next_asset_number(data)
        original_name = name or os.path.basename(resolved)
        stored = _store_copy(resolved, number, original_name)
        asset = {
            "id": f"AST-{number:04d}",
            "number": number,
            "name": original_name,
            "category": _normalize_category(category),
            "kind": _kind_from_ext(os.path.splitext(stored["filename"])[1]),
            "description": description or "",
            "filename": stored["filename"],
            "path": stored["path"],
            "url": stored["url"],
            "source": source_type,
            "source_label": source_label,
            "origin_path": origin_path or resolved,
            "created_at": _now_iso(),
            "updated_at": _now_iso(),
        }
        if voice:
            asset["voice"] = dict(voice)
        data["items"].append(asset)
        _save_index(data)

    logger.info("Created asset %s from %s", asset["id"], resolved)
    return _public(asset)


def create_asset_from_upload(
    file_obj: Any,
    filename: str,
    *,
    category: str = "other",
    name: Optional[str] = None,
    description: str = "",
    voice: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    ensure_assets_dirs()
    ext = os.path.splitext(filename or "")[1].lower()
    os.makedirs(settings.TEMP_DIR, exist_ok=True)
    tmp_path = os.path.join(settings.TEMP_DIR, f"asset_upload_{uuid.uuid4().hex}{ext}")
    with open(tmp_path, "wb") as buffer:
        shutil.copyfileobj(file_obj, buffer)
    try:
        return create_asset(
            tmp_path,
            category=category,
            name=name or os.path.basename(filename or tmp_path),
            description=description,
            source_type="manual",
            source_label="手动上传",
            voice=voice,
        )
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass


def create_voice_design_asset(
    *,
    name: str,
    description: str = "",
    voice: Dict[str, Any],
) -> Dict[str, Any]:
    """保存文字设计的音色资产：无需音频文件，音色描述本身即为合成入参。"""
    with _lock:
        data = _load_index()
        number = _next_asset_number(data)
        timestamp = _now_iso()
        asset = {
            "id": f"AST-{number:04d}",
            "number": number,
            "name": name or "文字设计音色",
            "category": "voice",
            "kind": "audio",
            "description": description or "",
            "filename": "",
            "path": "",
            "url": "",
            "source": "manual",
            "source_label": "文字设计音色",
            "origin_path": "",
            "created_at": timestamp,
            "updated_at": timestamp,
            "voice": dict(voice),
        }
        data["items"].append(asset)
        _save_index(data)
    logger.info("Created designed voice asset %s", asset["id"])
    return _public(asset)


def update_asset(asset_id: str, **fields: Any) -> Dict[str, Any]:
    with _lock:
        data = _load_index()
        target = next((item for item in data["items"] if item.get("id") == asset_id), None)
        if not target:
            raise KeyError(asset_id)
        if fields.get("name") is not None:
            target["name"] = str(fields["name"]).strip() or target.get("name")
        if fields.get("description") is not None:
            target["description"] = str(fields["description"])
        if fields.get("category") is not None:
            target["category"] = _normalize_category(fields["category"])
        target["updated_at"] = _now_iso()
        _save_index(data)
        return _public(target)


def delete_asset(asset_id: str) -> bool:
    with _lock:
        data = _load_index()
        target = next((item for item in data["items"] if item.get("id") == asset_id), None)
        if not target:
            return False
        data["items"] = [item for item in data["items"] if item.get("id") != asset_id]
        _save_index(data)
    path = target.get("path")
    if path and os.path.exists(path):
        try:
            os.remove(path)
        except OSError:
            logger.warning("Failed to remove asset file: %s", path, exc_info=True)
    logger.info("Deleted asset %s", asset_id)
    return True


# ───────────────────────── 项目产出扫描 ─────────────────────────

def _session_title(data: Dict[str, Any], session_id: str) -> str:
    meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
    for key in ("title", "name", "idea"):
        value = meta.get(key) or data.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()[:40]
    return f"项目 {session_id}"


def _walk_media(value: Any, group: str, created_at: str, bucket: List[Dict[str, Any]]) -> None:
    if isinstance(value, str):
        ext = os.path.splitext(value.split("?")[0])[1].lower()
        if ext in MEDIA_EXTS:
            bucket.append({
                "path": value,
                "kind": _kind_from_ext(ext),
                "title": os.path.basename(value),
                "group": group,
                "created_at": created_at,
            })
    elif isinstance(value, list):
        for entry in value:
            _walk_media(entry, group, created_at, bucket)
    elif isinstance(value, dict):
        for entry in value.values():
            _walk_media(entry, group, created_at, bucket)


def _collect_session_sources(limit: int) -> List[Dict[str, Any]]:
    session_dir = settings.SESSION_DIR
    if not os.path.isdir(session_dir):
        return []
    files = []
    for filename in os.listdir(session_dir):
        if not filename.endswith(".json"):
            continue
        full = os.path.join(session_dir, filename)
        try:
            files.append((os.path.getmtime(full), full))
        except OSError:
            continue
    files.sort(reverse=True)
    items: List[Dict[str, Any]] = []
    for _, full in files[:limit]:
        try:
            with open(full, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            continue
        session_id = data.get("session_id") or os.path.splitext(os.path.basename(full))[0]
        group = _session_title(data, session_id)
        created_at = data.get("updated_at") or data.get("created_at") or ""
        bucket: List[Dict[str, Any]] = []
        _walk_media(data.get("artifacts") or {}, group, created_at, bucket)
        for entry in bucket:
            entry["source"] = "session"
            entry["source_ref"] = session_id
            items.append(entry)
    return items


def _collect_task_sources(limit: int) -> List[Dict[str, Any]]:
    try:
        from pipelines.storage import list_tasks
        records = list_tasks(limit=limit)
    except Exception:
        logger.warning("Failed to list pipeline tasks for asset sources", exc_info=True)
        return []
    items: List[Dict[str, Any]] = []
    for record in records:
        pipeline = record.get("pipeline") or "pipeline"
        group = f"一键成片 · {pipeline}"
        created_at = record.get("created_at") or ""
        for artifact in record.get("artifacts") or []:
            if not isinstance(artifact, dict):
                continue
            path = artifact.get("path")
            kind = artifact.get("kind")
            if not path or kind not in ("image", "video", "audio"):
                continue
            items.append({
                "path": path,
                "kind": kind,
                "title": artifact.get("name") or os.path.basename(path),
                "group": group,
                "created_at": created_at,
                "source": "task",
                "source_ref": record.get("task_id") or "",
            })
    return items


def _collect_sandbox_sources() -> List[Dict[str, Any]]:
    history_file = os.path.join(settings.RESULT_DIR, "sandbox", "history.json")
    if not os.path.exists(history_file):
        return []
    try:
        with open(history_file, "r", encoding="utf-8") as f:
            history = json.load(f)
    except Exception:
        return []
    items: List[Dict[str, Any]] = []
    for record in history if isinstance(history, list) else []:
        if not isinstance(record, dict):
            continue
        output = record.get("output") if isinstance(record.get("output"), dict) else {}
        created_at = record.get("created_at") or ""
        bucket: List[Dict[str, Any]] = []
        _walk_media(output, "临时工作台", created_at, bucket)
        for entry in bucket:
            entry["source"] = "sandbox"
            entry["source_ref"] = record.get("id") or ""
            items.append(entry)
    return items


def _collect_image_text_sources() -> List[Dict[str, Any]]:
    history_file = os.path.join(settings.RESULT_DIR, "image_text", "history.json")
    if not os.path.exists(history_file):
        return []
    try:
        with open(history_file, "r", encoding="utf-8") as f:
            history = json.load(f)
    except Exception:
        return []
    items: List[Dict[str, Any]] = []
    for record in history if isinstance(history, list) else []:
        if not isinstance(record, dict):
            continue
        task_id = record.get("task_id") or record.get("id")
        if not task_id:
            continue
        title = record.get("title") or record.get("topic") or "图文作品"
        group = f"图文创作 · {str(title)[:24]}"
        created_at = record.get("created_at") or ""
        task_dir = os.path.join(settings.RESULT_DIR, "image_text", str(task_id))
        for image in record.get("images") or []:
            if isinstance(image, dict):
                filename = image.get("filename")
            elif isinstance(image, str):
                filename = os.path.basename(image)
            else:
                filename = None
            if not filename:
                continue
            items.append({
                "path": os.path.join(task_dir, filename),
                "kind": "image",
                "title": filename,
                "group": group,
                "created_at": created_at,
                "source": "image_text",
                "source_ref": str(task_id),
            })
    return items


def _collect_vibe_sources(limit: int) -> List[Dict[str, Any]]:
    session_dir = os.path.join(settings.CODE_DIR, "data", "vibe_sessions")
    if not os.path.isdir(session_dir):
        return []
    files = []
    for filename in os.listdir(session_dir):
        if not filename.endswith(".json"):
            continue
        full = os.path.join(session_dir, filename)
        try:
            files.append((os.path.getmtime(full), full))
        except OSError:
            continue
    files.sort(reverse=True)
    items: List[Dict[str, Any]] = []
    for _, full in files[:limit]:
        try:
            with open(full, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            continue
        session_id = data.get("session_id") or os.path.splitext(os.path.basename(full))[0]
        params = data.get("params") if isinstance(data.get("params"), dict) else {}
        topic = ((data.get("steps") or {}).get("topic") or {}).get("artifact") or {}
        title = topic.get("title") or params.get("idea") or f"知识短片 {session_id}"
        group = f"Vibe知识大赏 · {str(title)[:24]}"
        created_at = data.get("updated_at") or data.get("created_at") or ""
        bucket: List[Dict[str, Any]] = []
        for step, entry in (data.get("steps") or {}).items():
            if isinstance(entry, dict) and entry.get("artifact"):
                _walk_media(entry.get("artifact"), f"{group} · {step}", created_at, bucket)
        for entry in bucket:
            entry["source"] = "vibe"
            entry["source_ref"] = session_id
            items.append(entry)
    return items


def list_project_sources(limit_sessions: int = 30, limit_tasks: int = 40) -> Dict[str, Any]:
    with _lock:
        existing_index = _load_index()
    added_paths = {
        os.path.normcase(os.path.abspath(item["origin_path"]))
        for item in existing_index["items"]
        if item.get("origin_path") and os.path.exists(item["origin_path"])
    }

    raw = (
        _collect_session_sources(limit_sessions)
        + _collect_task_sources(limit_tasks)
        + _collect_sandbox_sources()
        + _collect_image_text_sources()
        + _collect_vibe_sources(limit_sessions)
    )

    seen = set()
    items: List[Dict[str, Any]] = []
    for entry in raw:
        resolved = resolve_source_path(entry.get("path") or "")
        if not resolved or not os.path.isfile(resolved):
            continue
        key = os.path.normcase(os.path.abspath(resolved))
        if key in seen:
            continue
        seen.add(key)
        url = path_to_url(resolved)
        if not url:
            continue
        items.append({
            **entry,
            "key": key,
            "abs_path": resolved,
            "url": url,
            "already_added": key in added_paths,
            "created_at": entry.get("created_at") or "",
        })

    items.sort(key=lambda item: item.get("created_at") or "", reverse=True)
    return {"items": items, "total": len(items)}
