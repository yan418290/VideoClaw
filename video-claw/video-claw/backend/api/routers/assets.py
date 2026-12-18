import io
import logging
import os
import uuid
from typing import Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel

import assets_store
from config import settings

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Assets"])

ALLOWED_UPLOAD_EXTS = {
    ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif",
    ".mp4", ".mov", ".avi", ".mkv", ".webm",
    ".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg",
    ".txt", ".md", ".pdf", ".json",
}

AUDIO_UPLOAD_EXTS = {".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg"}


class AssetImportRequest(BaseModel):
    source_path: str
    category: str = "other"
    name: Optional[str] = None
    description: str = ""
    source: str = "project"
    source_label: str = ""


class AssetUpdateRequest(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    category: Optional[str] = None


@router.get("/api/assets")
async def get_assets(category: Optional[str] = None, q: Optional[str] = None):
    return assets_store.list_assets(category=category, query=q)


@router.get("/api/assets/sources")
async def get_asset_sources(limit: int = 30, task_limit: int = 40):
    return assets_store.list_project_sources(limit_sessions=limit, limit_tasks=task_limit)


@router.post("/api/assets/upload")
async def upload_asset(
    file: UploadFile = File(...),
    category: str = Form("other"),
    name: str = Form(""),
    description: str = Form(""),
):
    filename = file.filename or "asset"
    ext = os.path.splitext(filename)[1].lower()
    if ext not in ALLOWED_UPLOAD_EXTS:
        raise HTTPException(
            status_code=400,
            detail=f"仅支持 {', '.join(sorted(ALLOWED_UPLOAD_EXTS))} 格式的文件",
        )
    try:
        return assets_store.create_asset_from_upload(
            file.file,
            filename,
            category=category,
            name=name.strip() or os.path.splitext(filename)[0],
            description=description,
        )
    except Exception as exc:
        logger.error("Failed to upload asset: %s", exc, exc_info=True)
        raise HTTPException(status_code=500, detail=f"资产上传失败: {exc}")


@router.post("/api/assets/import")
async def import_asset(payload: AssetImportRequest):
    try:
        return assets_store.create_asset(
            payload.source_path,
            category=payload.category,
            name=payload.name,
            description=payload.description,
            source_type=payload.source or "project",
            source_label=payload.source_label,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        logger.error("Failed to import asset: %s", exc, exc_info=True)
        raise HTTPException(status_code=500, detail=f"资产导入失败: {exc}")


@router.post("/api/assets/voices/clone")
async def clone_voice(
    file: UploadFile = File(...),
    name: str = Form(""),
    description: str = Form(""),
    provider: str = Form(""),
    model: str = Form(""),
    language: str = Form("zh-CN"),
    sample_url: str = Form(""),
):
    """上传音频样本并调用厂商克隆接口，保存为可全局使用的「声音」资产。"""
    filename = file.filename or "voice.mp3"
    ext = os.path.splitext(filename)[1].lower()
    if ext not in AUDIO_UPLOAD_EXTS:
        raise HTTPException(
            status_code=400,
            detail=f"声音克隆仅支持音频文件：{', '.join(sorted(AUDIO_UPLOAD_EXTS))}",
        )

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="音频样本为空，请重新上传。")

    from pipelines.tts import TTS_PROVIDERS, clone_voice_dashscope, clone_voice_minimax

    key = (provider or settings.TTS_PROVIDER or "edge").strip().lower()
    meta = TTS_PROVIDERS.get(key)
    if meta is None:
        raise HTTPException(status_code=400, detail=f"不支持的 TTS 厂商: {key}")

    model = (model or "").strip()
    voice_id = ""
    status = "unsupported"
    message = f"{meta['label']} 暂不支持声音克隆，样本已保存为声音资产。"

    if meta.get("supports_clone"):
        os.makedirs(settings.TEMP_DIR, exist_ok=True)
        tmp_path = os.path.join(settings.TEMP_DIR, f"voice_clone_{uuid.uuid4().hex}{ext}")
        with open(tmp_path, "wb") as buffer:
            buffer.write(data)
        try:
            if key == "dashscope":
                result = await clone_voice_dashscope(
                    tmp_path,
                    model=model or None,
                    language=language,
                    sample_url=sample_url.strip() or None,
                )
            elif key == "minimax":
                result = await clone_voice_minimax(
                    tmp_path,
                    filename,
                    model=model or None,
                    language=language,
                )
            else:
                result = {}
            voice_id = result.get("voice_id", "")
            model = result.get("model", model)
            if voice_id:
                status = "cloned"
                message = "声音克隆成功，可在生成配置中全局选用。"
            else:
                status = "failed"
                message = "厂商未返回音色 ID，请稍后重试。"
        except Exception as exc:
            logger.error("Voice cloning failed (%s): %s", key, exc, exc_info=True)
            status = "failed"
            message = f"声音克隆失败：{exc}"
        finally:
            try:
                os.remove(tmp_path)
            except OSError:
                pass

    voice_meta = {
        "provider": key,
        "label": meta["label"],
        "model": model or meta.get("default_model", ""),
        "voice_id": voice_id,
        "status": status,
        "source": "clone",
        "language": language or "zh-CN",
        "message": message,
        "sample_filename": filename,
    }

    try:
        asset = assets_store.create_asset_from_upload(
            io.BytesIO(data),
            filename,
            category="voice",
            name=name.strip() or os.path.splitext(filename)[0],
            description=description,
            voice=voice_meta,
        )
    except Exception as exc:
        logger.error("Failed to save voice asset: %s", exc, exc_info=True)
        raise HTTPException(status_code=500, detail=f"声音保存失败: {exc}")

    return {
        **asset,
        "clone": {"provider": key, "status": status, "message": message, "voice_id": voice_id},
    }


@router.get("/api/tts/providers")
async def get_tts_providers():
    """返回可配置的 TTS 厂商能力与当前默认配置。"""
    from pipelines.tts import list_tts_providers

    return {
        "providers": list_tts_providers(),
        "default": {
            "provider": settings.TTS_PROVIDER,
            "model": settings.TTS_MODEL,
            "voice": settings.TTS_VOICE,
            "speed": settings.TTS_SPEED,
        },
    }


@router.patch("/api/assets/{asset_id}")
async def update_asset(asset_id: str, payload: AssetUpdateRequest):
    try:
        return assets_store.update_asset(
            asset_id,
            name=payload.name,
            description=payload.description,
            category=payload.category,
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="资产不存在")


@router.delete("/api/assets/{asset_id}")
async def delete_asset(asset_id: str):
    if not assets_store.delete_asset(asset_id):
        raise HTTPException(status_code=404, detail="资产不存在")
    return {"status": "ok", "id": asset_id}
