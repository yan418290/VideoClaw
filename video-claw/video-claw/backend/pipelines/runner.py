import asyncio
import logging
import traceback

from . import action_transfer, digital_human, product_promo, short_drama, standard, talk_explainer
from .queue import task_queue
from .storage import mark_cancelled, mark_completed, mark_failed, mark_running, update_task

try:
    from core.cost_tracker import cost_scope
except Exception:  # pragma: no cover
    from contextlib import nullcontext

    def cost_scope(name=""):
        return nullcontext(None)

try:
    from core.agent_context import agent_scope
except Exception:  # pragma: no cover
    from contextlib import nullcontext

    def agent_scope(name=None):
        return nullcontext(None)

logger = logging.getLogger(__name__)

PIPELINE_REGISTRY = {
    "standard": standard.run,
    "quick_create": standard.run,
    "action_transfer": action_transfer.run,
    "digital_human": digital_human.run,
    "short_drama": short_drama.run,
    "product_promo": product_promo.run,
    "talk_explainer": talk_explainer.run,
}


async def run_pipeline_task(task_id: str, pipeline: str, params: dict) -> None:
    runner = PIPELINE_REGISTRY.get(pipeline)
    if runner is None:
        logger.error("Unknown pipeline requested: task_id=%s pipeline=%s", task_id, pipeline)
        try:
            mark_failed(task_id, f"未知 pipeline：{pipeline}")
        except FileNotFoundError:
            pass
        return
    agent = "standard" if pipeline == "quick_create" else pipeline
    with cost_scope(f"pipeline:{task_id}") as scope, agent_scope(agent):
        try:
            logger.info("Pipeline task started: task_id=%s pipeline=%s", task_id, pipeline)
            mark_running(task_id)
            output, artifacts = await runner(task_id, params)
            mark_completed(task_id, output=output, artifacts=artifacts)
            try:
                update_task(task_id, cost=scope.summary() if scope else None)
            except Exception:
                logger.warning("Failed to persist cost: task_id=%s", task_id)
            logger.info(
                "Pipeline task completed: task_id=%s pipeline=%s artifacts=%d",
                task_id,
                pipeline,
                len(artifacts or []),
            )
        except asyncio.CancelledError:
            logger.info("Pipeline task cancelled: task_id=%s pipeline=%s", task_id, pipeline)
            try:
                mark_cancelled(task_id)
                # 用户主动取消：线程池里迟到的调用结果无效，丢弃本次不完整的费用统计
                if task_queue.is_cancelled(task_id):
                    update_task(task_id, cost=None)
                else:
                    update_task(task_id, cost=scope.summary() if scope else None)
            except FileNotFoundError:
                pass
            raise
        except Exception as exc:
            logger.exception("Pipeline task failed: task_id=%s pipeline=%s", task_id, pipeline)
            try:
                update_task(task_id, progress=0)
                mark_failed(task_id, f"{exc}\n{traceback.format_exc()}")
                update_task(task_id, cost=scope.summary() if scope else None)
            except FileNotFoundError:
                logger.warning("Pipeline task removed while recording failure: task_id=%s", task_id)
