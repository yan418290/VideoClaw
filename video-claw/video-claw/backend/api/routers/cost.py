"""AI 调用费用相关接口：模型定价查询与费用预估。"""

from typing import Optional

from fastapi import APIRouter
from pydantic import BaseModel

from core.cost_tracker import (
    estimate_operations,
    estimate_tokens,
    get_pricing,
    list_pricing,
)

router = APIRouter(prefix="/api/cost", tags=["Cost"])


class EstimateRequest(BaseModel):
    llm_model: Optional[str] = None
    llm_prompt: Optional[str] = None
    llm_input_tokens: int = 0
    llm_output_tokens: int = 0
    image_model: Optional[str] = None
    image_count: int = 0
    video_model: Optional[str] = None
    video_seconds: float = 0
    video_count: int = 1


@router.get("/pricing")
async def cost_get_pricing(model: Optional[str] = None):
    """返回模型定价（人民币）。传入 model 时返回单个模型定价。"""
    if model:
        return {"success": True, "pricing": get_pricing(model)}
    return {"success": True, "pricing": list_pricing(), "currency": "CNY"}


@router.post("/estimate")
async def cost_estimate(req: EstimateRequest):
    """按模型与规模预估 AI 调用费用（人民币）。"""
    input_tokens = req.llm_input_tokens
    if req.llm_prompt and not input_tokens:
        input_tokens = estimate_tokens(req.llm_prompt)
    result = estimate_operations(
        llm_model=req.llm_model,
        llm_input_tokens=input_tokens,
        llm_output_tokens=req.llm_output_tokens,
        image_model=req.image_model,
        image_count=req.image_count,
        video_model=req.video_model,
        video_seconds=req.video_seconds,
        video_count=req.video_count,
    )
    return {"success": True, **result}
